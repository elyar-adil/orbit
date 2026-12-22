const fs = require("node:fs/promises"),
  path = require("node:path"),
  crypto = require("node:crypto");
const exec = require("node:util").promisify(
  require("node:child_process").execFile,
);
const hash = (b) => crypto.createHash("sha256").update(b).digest("hex");
const skip = [".git", "node_modules", "__pycache__"];
const agents = ["codex", "gemini", "claude", "opencode"];
async function local(q) {
  const root = await fs.realpath(q.root),
    file = path.resolve(root, q.path || ".");
  const check = (p) => {
    let rel = path.relative(root, p);
    if (rel === ".." || rel.startsWith(".." + path.sep) || path.isAbsolute(rel))
      throw Error("路径超出项目范围");
  };
  check(file);
  check(await fs.realpath(q.op === "create" ? path.dirname(file) : file));
  const run = async (bin, ...args) =>
    (
      await exec(bin, args, {
        cwd: root,
        windowsHide: true,
        timeout: 25000,
        maxBuffer: 16000000,
      })
    ).stdout;
  const git = (...args) => run("git", ...args);
  const read = async (f) => {
    const stat = await fs.stat(f);
    if (!stat.isFile() || stat.size > 2000000)
      throw Error("仅支持 2 MB 以内的文本文件");
    const bytes = await fs.readFile(f);
    if (bytes.includes(0)) throw Error("无法打开二进制文件");
    return {
      body: new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
        bytes,
      ),
      version: hash(bytes),
    };
  };
  switch (q.op) {
    case "worktree": {
      if (!/^[a-f0-9]{12}$/.test(q.id)) throw Error("工作树编号无效");
      const base = (await git("rev-parse", "HEAD")).trim();
      const repo = (await git("rev-parse", "--show-toplevel")).trim();
      const dest = path.join(path.dirname(repo), ".uwa-worktrees", q.id);
      const branch = "uwa/" + q.id;
      await git("worktree", "add", "-b", branch, dest, base);
      return { root: path.join(dest, path.relative(repo, root)), branch, base };
    }
    case "integrate": {
      if (!/^[a-f0-9]{12}$/.test(q.id) || !/^[a-f0-9]{40,64}$/.test(q.base))
        throw Error("工作树参数无效");
      const repo = (await git("rev-parse", "--show-toplevel")).trim();
      const parent = path.dirname(repo);
      const current = path.join(parent, ".uwa-worktrees", q.id);
      const prefix = await fs.stat(current).then(() => "uwa", (err) => {
        if (err.code === "ENOENT") return "orbit";
        throw err;
      });
      const src = path.join(parent, "." + prefix + "-worktrees", q.id);
      if (
        (await git("-C", src, "branch", "--show-current")).trim() !==
        prefix + "/" + q.id
      )
        throw Error("工作树分支已改变");
      const patch = await git(
        "-C",
        src,
        "diff",
        "--binary",
        "--no-ext-diff",
        q.base,
      );
      if (!patch.trim())
        throw Error("暂无可带回的改动，新文件需先在工作树暂存");
      if (q.hash !== hash(patch)) return { hash: hash(patch), patch };
      const apply = (flag) =>
        new Promise((ok, fail) => {
          const proc = require("child_process").execFile(
            "git",
            ["apply", ...flag, "-"],
            { cwd: repo, windowsHide: true },
            (e) => (e ? fail(e) : ok()),
          );
          proc.stdin.on("error", () => {});
          proc.stdin.end(patch);
        });
      await apply(["--check"]);
      await apply([]);
      return { applied: true };
    }
    case "review": {
      if (!/^[a-f0-9]{40,64}$/.test(q.base)) throw Error("无效版本");
      return (
        (await git("status", "--short")) +
        "\n" +
        (await git("diff", "--no-color", q.base))
      );
    }
    case "info": {
      if (!(await fs.stat(root)).isDirectory()) throw Error("请选择文件夹");
      const available = await Promise.all(
        agents.map((a) =>
          run(process.platform === "win32" ? "where.exe" : "which", a).then(
            () => a,
            () => null,
          ),
        ),
      );
      return {
        root,
        agents: available.filter(Boolean),
        head: (
          await git("rev-parse", "--verify", "HEAD").catch(() => "")
        ).trim(),
        repository:
          (
            await git("rev-parse", "--is-inside-work-tree").catch(() => "")
          ).trim() === "true",
        branch: (await git("branch", "--show-current").catch(() => "")).trim(),
      };
    }
    case "list":
      return (await fs.readdir(file, { withFileTypes: true }))
        .filter((e) => !skip.includes(e.name))
        .map((e) => [e.name, e.isDirectory()])
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    case "read":
      return read(file);
    case "save":
      if (Buffer.byteLength(q.body) > 2000000) throw Error("文件超过 2 MB");
      if ((await read(file)).version !== q.version)
        throw Error("文件已在外部修改，请先备份编辑内容再重新打开");
      await fs.writeFile(file, q.body);
      return hash(q.body);
    case "create":
      return q.folder ? fs.mkdir(file) : fs.writeFile(file, "", { flag: "wx" });
    case "search": {
      let hits = [],
        needle = q.query.toLowerCase();
      async function walk(dir) {
        for (const e of await fs
          .readdir(dir, { withFileTypes: true })
          .catch(() => [])) {
          if (hits.length >= 100) return;
          const f = path.join(dir, e.name);
          if (e.isDirectory() && ![...skip, "dist", ".venv"].includes(e.name))
            await walk(f);
          if (!e.isFile()) continue;
          const data = await read(f).catch(() => null);
          if (!data) continue;
          for (const [n, s] of data.body.split("\n").entries()) {
            if (s.toLowerCase().includes(needle))
              hits.push([
                path.relative(root, f),
                n + 1,
                s.trim().slice(0, 160),
              ]);
            if (hits.length >= 100) return;
          }
        }
      }
      await walk(root);
      return hits;
    }
    case "status":
      return (
        await Promise.all([
          git("status", "--short"),
          git("diff", "--no-color"),
          git("diff", "--cached", "--no-color"),
        ])
      ).join("\n");
    case "stage":
      return git("add", "-A", "--", ".");
    case "commit":
      return git("commit", "-m", q.message);
    case "log":
      return git("log", "-30", "--oneline", "--decorate");
    default:
      throw Error("未知操作");
  }
}
module.exports = { local, agents };

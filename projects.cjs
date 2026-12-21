const fs = require("node:fs/promises");
const path = require("node:path");
const exec = require("node:util").promisify(
  require("node:child_process").execFile,
);

function validateRemote(remote) {
  if (typeof remote !== "string" || /[\s\\\x00-\x1f]/.test(remote))
    throw Error("请输入有效仓库地址");
  if (/^git@[a-zA-Z0-9][\w.-]*:[\w./-]+$/.test(remote)) return remote;
  const url = new URL(remote);
  if (
    !["https:", "ssh:"].includes(url.protocol) ||
    !url.hostname ||
    url.pathname.length < 2 ||
    url.search ||
    url.hash ||
    url.password ||
    (url.protocol === "https:" && url.username)
  )
    throw Error("请使用 HTTPS 或 SSH 地址，勿在地址中填写凭据");
  return remote;
}
async function createProject(parent, { name, remote }) {
  if (
    typeof name !== "string" ||
    !name.trim() ||
    name !== name.trim() ||
    /[\\/:*?"<>|\x00-\x1f]/.test(name) ||
    name.endsWith(".")
  )
    throw Error("请填写单个有效目录名");
  const root = path.join(await fs.realpath(parent), name);
  if (remote !== undefined) validateRemote(remote);
  await fs.mkdir(root).catch((e) => {
    if (e.code === "EEXIST")
      throw Error("目录已存在，请更换名称或直接打开原目录");
    throw e;
  });
  try {
    await exec(
      "git",
      remote === undefined
        ? ["init", "--initial-branch=main", "."]
        : ["clone", "--", remote, "."],
      {
        cwd: root,
        windowsHide: true,
        timeout: 300000,
        env: {
          ...process.env,
          GIT_TERMINAL_PROMPT: "0",
          GIT_ALLOW_PROTOCOL: "https:ssh",
          GIT_SSH_COMMAND: "ssh -oBatchMode=yes -oStrictHostKeyChecking=yes",
        },
      },
    );
  } catch (e) {
    await fs.rmdir(root).catch(() => {});
    throw Error(
      e.code === "ENOENT"
        ? "未找到 Git，请先安装 Git"
        : (e.stderr || "操作失败，请检查 Git、仓库权限和网络").slice(-800),
    );
  }
  return root;
}
module.exports = { createProject, validateRemote };

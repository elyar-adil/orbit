const { readFileSync } = require("fs"),
  { execFile } = require("child_process");
const { agents, local } = require("./local.cjs");
const worker = readFileSync(
  require("path").join(__dirname, "worker.py"),
  "utf8",
);
const quote = (s) => "'" + s.replaceAll("'", "'\\''") + "'";
function command({ target, root, port, binding }, interactive = false, args = [], administrative = false) {
  if (!root || typeof root !== "string") throw Error("请输入项目目录");
  if (!target) {
    if (!interactive) throw Error("缺少目标");
    if (process.platform === "win32") {
      const powershell =
        process.env.SystemRoot +
        "\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
      if (args[0] === "bash") return [powershell, ["-NoLogo"]];
      const code =
        "& " + args.map((a) => "'" + a.replaceAll("'", "''") + "'").join(" ");
      return [
        powershell,
        [
          "-NoProfile",
          "-EncodedCommand",
          Buffer.from(code, "utf16le").toString("base64"),
        ],
      ];
    }
    return args[0] === "bash"
      ? [process.env.SHELL || "/bin/bash", ["-l"]]
      : [args[0], args.slice(1)];
  }
  if (
    !/^([\w.-]+@)?[a-zA-Z0-9_][\w.-]*$/.test(target) ||
    target.startsWith("-")
  )
    throw Error("SSH 地址应为别名或 user@host");
  if (port && (!/^[1-9]\d{0,4}$/.test(port) || port > 65535)) throw Error("端口无效");
  const run = interactive
    ? administrative
      ? "cd " + quote(root) + " && exec " + args.map(quote).join(" ")
      : "python3 -c " + quote(worker) + " " + quote(JSON.stringify({ root, binding, argv: args }))
    : "python3 -c " + quote(worker);
  return [
    "ssh",
    [
      ...(process.env.UWA_SSH_CONFIG
        ? ["-F", process.env.UWA_SSH_CONFIG]
        : []),
      "-oBatchMode=yes",
      "-oClearAllForwardings=yes",
      "-oControlMaster=no",
      "-oControlPath=none",
      "-oStrictHostKeyChecking=yes",
      "-oConnectTimeout=10",
      "-oServerAliveInterval=20",
      ...(port ? ["-p", String(port)] : []),
      interactive ? "-tt" : "-T",
      "--",
      target,
      "sh -lc " + quote(run),
    ],
  ];
}

function request(q) {
  if (q.op === "service") return require("./service.cjs").service(q.method, q.data);
  if (q.op === "remotePrimaryCatalog" || q.op === "remotePrimaryView") {
    const binding=q.binding;
    if(!q.target || !binding || q.root!==binding.root || !binding.nodeId || !binding.repoRoot ||
       !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(binding.base||""))
      throw Error("Verified committed SSH workspace required; reconnect before reading remote primary");
    if(q.op==="remotePrimaryView" && (typeof q.primaryId!=="string"||typeof q.botId!=="string"))
      throw Error("Observed remote Bot and primary identity required");
    const args=q.op==="remotePrimaryCatalog"?["session","catalog"]:["session","view",q.primaryId,"--bot="+q.botId];
    args.push("--binding-json="+JSON.stringify(binding));
    return require("./remote-daemon.cjs").remoteRpc(q.target,q.port,args,binding.nodeId).then(response=>{
      const view=response.result;
      if(response.nodeId!==binding.nodeId || !view?.binding ||
         ["nodeId","root","repoRoot","base","branch"].some(field=>view.binding[field]!==binding[field]) ||
         (q.op==="remotePrimaryView" && (view.id!==q.primaryId||view.botId!==q.botId)))
        throw Error("Remote primary identity mismatch");
      return view;
    });
  }
  if (q.op === "opencodeModels") {
    const [bin, args] = command(q, true, ["opencode", "models"]);
    if (q.target) args[args.indexOf("-tt")] = "-T";
    return new Promise((resolve, reject) => {
      execFile(
        bin,
        args,
        {
          cwd: q.target ? undefined : q.root,
          windowsHide: true,
          timeout: 30000,
          maxBuffer: 2 * 1024 * 1024,
          env: { ...process.env, NO_COLOR: "1" },
        },
        (err, out) => {
          if (err) return reject(Error("无法读取 OpenCode 模型列表"));
          const ids = out
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter((line) => /^[\w.-]+\/[^\s/]+(?:\/[^\s/]+)*$/.test(line));
          resolve([...new Set(ids)].sort());
        },
      );
    });
  }
  if (!q.target) return local(q);
  return new Promise((resolve, reject) => {
    const [bin, args] = command(q);
    const proc = execFile(
      bin,
      args,
      { timeout: 35000, maxBuffer: 16000000, windowsHide: true },
      (err, out, stderr) => {
        if (err) return reject(Error(stderr || err.code));
        try {
          resolve(JSON.parse(out));
        } catch {
          reject(Error("无法解析远端输出，请检查 shell 启动脚本"));
        }
      },
    );
    proc.stdin.on("error", () => {});
    proc.stdin.end(JSON.stringify(q));
  });
}
function launch(q, output) {
  if (q.agent && !agents.includes(q.agent)) throw Error("未知工具");
  const prompt = q.prompt?.startsWith("-") ? " " + q.prompt : q.prompt;
  const flags = { gemini: ["-i"], opencode: ["--prompt"] };
  const args = q.agent
    ? [q.agent, ...(prompt ? [...(flags[q.agent] || []), prompt] : [])]
    : ["bash", "-l"];
  const [bin, argv] = command(q, true, args, !!(q.verify || q.forward));
  if (q.verify && q.target) {
    argv[argv.indexOf("-oStrictHostKeyChecking=yes")] =
      "-oStrictHostKeyChecking=ask";
    argv[argv.indexOf("-oBatchMode=yes")] = "-oBatchMode=no";
    argv[argv.length - 1] = "echo 'SSH OK'";
  }
  if (q.forward) {
    const { local, remote } = q.forward;
    if (
      !q.target ||
      ![local, remote].every((n) => /^[1-9]\d{0,4}$/.test(n) && +n <= 65535)
    )
      throw Error("端口无效");
    argv.splice(argv.indexOf("-oClearAllForwardings=yes"), 1);
    argv.splice(
      argv.indexOf("-tt"),
      4,
      "-N",
      "-T",
      "-oExitOnForwardFailure=yes",
      "-L",
      "127.0.0.1:" + local + ":127.0.0.1:" + remote,
      "--",
      q.target,
    );
    output(
      "正在建立转发 127.0.0.1:" +
        local +
        " → " +
        q.target +
        ":" +
        remote +
        "\r\n保持此会话打开，关闭时停止转发。\r\n",
    );
  }
  return require("node-pty").spawn(bin, argv, {
    name: "xterm-256color",
    cwd: q.target ? require("os").homedir() : q.root,
    cols: q.cols,
    rows: q.rows,
    env: { ...process.env, TERM: "xterm-256color" },
  });
}
module.exports = { request, launch, command };

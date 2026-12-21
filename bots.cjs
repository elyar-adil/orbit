const { spawn } = require("node:child_process");
const { createInterface } = require("node:readline");
const { command } = require("./backend.cjs");

function invocation(q) {
  const { agent, model, session, prompt } = q;
  if (!prompt?.trim() || prompt.length > 100000)
    throw Error("任务不能为空且最多 100000 字符");
  if (session && !/^[\w-]{1,160}$/.test(session)) throw Error("会话 ID 无效");
  const m = model ? ["--model", model] : [];
  let args,
    input = prompt;
  switch (agent) {
    case "codex":
      args = [
        "exec",
        "--sandbox",
        "workspace-write",
        "--skip-git-repo-check",
        "--json",
        ...m,
        ...(session ? ["resume", session] : []),
        "-",
      ];
      break;
    case "claude":
      args = [
        "-p",
        "--output-format",
        "stream-json",
        "--verbose",
        ...m,
        ...(session ? ["--resume", session] : []),
      ];
      break;
    case "gemini":
      args = [
        "--output-format",
        "stream-json",
        "-p",
        "请处理标准输入中的任务",
        ...m,
        ...(session ? ["--resume", session] : []),
      ];
      break;
    case "opencode":
      args = [
        "run",
        "--format",
        "json",
        ...m,
        ...(session ? ["--session", session] : []),
        "请处理标准输入中的任务",
      ];
      break;
    default:
      throw Error("未知 Bot 引擎");
  }
  if (q.target) {
    const [bin, ssh] = command(q, true, [agent, ...args]);
    ssh[ssh.indexOf("-tt")] = "-T";
    return [bin, ssh, input];
  }
  if (process.platform === "win32") {
    const [bin, argv] = command(q, true, [agent, ...args]);
    const code =
      "$OutputEncoding=[Console]::InputEncoding=[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); [Console]::In.ReadToEnd() | " +
      Buffer.from(argv.at(-1), "base64").toString("utf16le") +
      "; exit $LASTEXITCODE";
    argv[argv.length - 1] = Buffer.from(code, "utf16le").toString("base64");
    return [bin, argv, input];
  }
  return [agent, args, input];
}
function parseEvent(e, emit) {
  const session = e.thread_id || e.session_id || e.sessionID;
  if (session) emit({ session });
  const text = (body) => {
    if (body) emit({ text: body });
  };
  const tool = (body) => {
    if (body) emit({ tool: String(body).slice(0, 1000) });
  };
  if (e.type === "error" || e.type === "turn.failed" || e.is_error)
    return emit({
      error:
        e.error?.message ||
        e.error?.data?.message ||
        e.message?.text ||
        e.result ||
        JSON.stringify(e).slice(0, 1600),
    });
  if (e.item) {
    const a = e.item;
    if (a.type === "agent_message" && e.type === "item.completed")
      text(a.text + "\n");
    if (e.type === "item.started" || a.type === "file_change")
      tool(a.command || a.changes?.map((c) => c.path).join(", ") || a.tool);
  }
  if (e.type === "assistant" && Array.isArray(e.message?.content))
    for (const c of e.message.content) {
      if (c.type === "text") text(c.text + "\n");
      if (c.type === "tool_use")
        tool(c.name + " " + (c.input?.command || c.input?.file_path || ""));
    }
  if (e.type === "message" && e.role === "assistant") text(e.content);
  if (e.type === "text") text(e.part?.text);
  if (e.type === "tool_use") tool(e.tool_name || e.part?.tool);
  if (e.type === "result" && e.result) emit({ summary: e.result });
  if (e.usage?.output_tokens) emit({ tokens: e.usage.output_tokens });
}
function runBot(q, output) {
  const [bin, args, input] = invocation(q);
  const child = spawn(bin, args, {
    cwd: q.target ? require("os").homedir() : q.root,
    windowsHide: true,
    detached: process.platform !== "win32",
    env: { ...process.env, NO_COLOR: "1" },
  });
  let diag = "",
    error = "",
    text = "",
    closed = false;
  function send(e) {
    if (e.error) error = String(e.error);
    if (e.text) text += e.text;
    if (e.summary && !text) send({ text: e.summary });
    output(e);
  }
  child.stdin.on("error", () => {});
  child.stdin.end(input);
  child.stderr
    .setEncoding("utf8")
    .on("data", (s) => (diag = (diag + s).slice(-3000)));
  createInterface({ input: child.stdout }).on("line", (line) => {
    try {
      parseEvent(JSON.parse(line), send);
    } catch {
      if (line.trim()) send({ tool: line.slice(0, 500) });
    }
  });
  child.on("error", (e) => (error = e.message));
  child.on("close", (code) => {
    closed = true;
    output({
      done: true,
      error:
        error ||
        (code !== 0 || !text ? diag || "未收到 Bot 回复，退出码 " + code : ""),
    });
  });
  return {
    kill() {
      if (closed || !child.pid) return;
      if (process.platform === "win32")
        spawn("taskkill", ["/pid", String(child.pid), "/t", "/f"], {
          windowsHide: true,
        });
      else {
        try {
          process.kill(-child.pid, "SIGTERM");
        } catch {}
      }
    },
  };
}
module.exports = { invocation, runBot, parseEvent };

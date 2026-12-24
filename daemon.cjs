// A detached local executor; no network listener outside loopback and no boot autostart.
const net = require("node:net");
const fs = require("node:fs");
const path = require("node:path");
const { randomBytes, timingSafeEqual } = require("node:crypto");
const { service, trackedRun, serviceDir } = require("./service.cjs");
const { runBot } = require("./bots.cjs");
const dir = serviceDir(),
  descriptor = path.join(dir, "daemon.json"),
  lock = path.join(dir, "daemon.lock");
const token = randomBytes(32).toString("hex");
// Fingerprint the actual running code at boot, not the files found by a later client.
const runtime = require("./remote-daemon.cjs").runtimeFingerprint();
const handles = new Map();
let ownsLock = false,
  stopping = false;
const privateWrite = (p, data, flag = "w") =>
  fs.writeFileSync(p, JSON.stringify(data), { mode: 0o600, flag });
function cleanup() {
  if (!ownsLock) return;
  try {
    if (JSON.parse(fs.readFileSync(descriptor, "utf8")).token === token)
      fs.unlinkSync(descriptor);
  } catch {}
  try {
    if (JSON.parse(fs.readFileSync(lock, "utf8")).token === token)
      fs.unlinkSync(lock);
  } catch {}
}
function authorized(value) {
  return (
    typeof value === "string" &&
    value.length === token.length &&
    timingSafeEqual(Buffer.from(value), Buffer.from(token))
  );
}
function action(method, data) {
  if (method === "status")
    return { pid: process.pid, version: 1, active: handles.size, runtime };
  if (method === "stop") {
    if (data?.runtime && data.runtime !== runtime)
      throw Error("Daemon runtime version mismatch");
    if (handles.size)
      throw Error("Daemon has active tasks; stop those explicitly first");
    stopping = true;
    return { stopped: true };
  }
  if (method === "start") {
    if (stopping) throw Error("Daemon is stopping");
    const q = { ...data };
    if (q.target)
      throw Error("Background daemon preview supports local tasks only");
    q.root = fs.realpathSync(q.root);
    if (!fs.statSync(q.root).isDirectory())
      throw Error("Workspace is not a directory");
    if (q.botId) service("bot.get", { id: q.botId });
    const handle = trackedRun(
      q,
      (event) => {
        if (event.done) handles.delete(event.taskId);
      },
      runBot,
    );
    if (!handle.reused) handles.set(handle.id, handle);
    return { id: handle.id, reused: handle.reused === true };
  }
  throw Error("Unknown daemon method");
}
async function main() {
  service("bot.list"); // Creates/validates the private state directory.
  privateWrite(lock, { pid: process.pid, token }, "wx");
  ownsLock = true;
  const server = net.createServer((socket) => {
    let buffer = "";
    socket.setEncoding("utf8");
    socket.setTimeout(5000, () => socket.destroy());
    socket.on("error", () => {});
    socket.on("data", (chunk) => {
      buffer += chunk;
      if (Buffer.byteLength(buffer) > 512 * 1024) {
        socket.destroy();
        return;
      }
      const i = buffer.indexOf("\n");
      if (i < 0) return;
      socket.removeAllListeners("data");
      let result;
      try {
        const request = JSON.parse(buffer.slice(0, i));
        if (!authorized(request.token))
          throw Error("Daemon authentication denied");
        result = { value: action(request.method, request.data) };
      } catch (error) {
        result = { error: error.message };
      }
      socket.end(JSON.stringify(result) + "\n");
      if (stopping)
        server.close(() => {
          cleanup();
          process.exit(0);
        });
    });
  });
  server.on("error", (error) => {
    console.error(error.message);
    cleanup();
    process.exit(1);
  });
  server.listen(0, "127.0.0.1", () => {
    const tmp = descriptor + "." + process.pid;
    privateWrite(
      tmp,
      { pid: process.pid, port: server.address().port, token, version: 1 },
      "wx",
    );
    fs.renameSync(tmp, descriptor);
  });
  // Unsolicited signals stop accepting new work; existing operations become unknown
  // if this process exits before confirmation. Never silently re-run them.
  for (const signal of ["SIGINT", "SIGTERM"])
    process.once(signal, () => {
      stopping = true;
      for (const handle of handles.values()) handle.kill();
      server.close();
      setTimeout(() => {
        cleanup();
        process.exit(0);
      }, 7000);
    });
  process.on("exit", cleanup);
}
main().catch((error) => {
  console.error(error.message);
  cleanup();
  process.exitCode = 1;
});

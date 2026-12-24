// Owner-only administration of an existing Linux SSH account. SSH transports
// an authenticated one-shot command; the daemon never binds beyond loopback.
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { execFile } = require("node:child_process");
const { command } = require("./backend.cjs");
const names = [
  "backend.cjs",
  "bots.cjs",
  "cli.cjs",
  "daemon.cjs",
  "daemon-client.cjs",
  "delegations.cjs",
  "local.cjs",
  "service.cjs",
  "worker.py",
  "remote-daemon.cjs",
  "remote-bootstrap.py",
];
function bundle() {
  const files = Object.fromEntries(
    names.map((name) => [
      name,
      fs.readFileSync(path.join(__dirname, name), "utf8"),
    ]),
  );
  const manifest = Object.fromEntries(
    names.map((name) => [
      name,
      createHash("sha256").update(files[name]).digest("hex"),
    ]),
  );
  return { files, manifest };
}
function runtimeFingerprint(manifest = bundle().manifest) {
  const canonical = Object.keys(manifest)
    .sort()
    .map((name) => [name, manifest[name]]);
  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}
function exchange(target, port, payload) {
  const script = fs.readFileSync(
    path.join(__dirname, "remote-bootstrap.py"),
    "utf8",
  );
  const [bin, args] = command({ target, port, root: "." }, true, [
    "python3",
    "-c",
    script,
  ]);
  args[args.indexOf("-tt")] = "-T";
  // Ignore configured forwarding and cached multiplexed connections; authenticate
  // the host key each connection and don't open additional listeners.
  args.splice(
    0,
    0,
    "-oClearAllForwardings=yes",
    "-oControlMaster=no",
    "-oControlPath=none",
  );
  return new Promise((resolve, reject) => {
    const child = execFile(
      bin,
      args,
      {
        timeout: 35000,
        maxBuffer: 4 * 1024 * 1024,
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        if (error)
          return reject(
            Error(
              "SSH daemon transport failed: " +
                (stderr.trim() || error.message),
            ),
          );
        try {
          const result = JSON.parse(stdout);
          if (result.error) {
            const error = Error(result.error);
            error.known = result.uncertain !== true;
            return reject(error);
          }
          if (!result.value) throw Error("No confirmed remote response");
          resolve(result.value);
        } catch (error) {
          reject(Error("Invalid SSH daemon response: " + error.message));
        }
      },
    );
    child.stdin.on("error", () => {});
    child.stdin.end(JSON.stringify(payload));
  });
}
async function remoteService(method, target, port) {
  if (!target) throw Error("SSH target is required");
  if (!["start", "status", "stop"].includes(method))
    throw Error("Unsupported remote service method");
  const { files, manifest } = bundle();
  // Repeat connects send only the manifest, not the executable bundle.
  if (method === "start") {
    const probe = await exchange(target, port, { method: "probe", manifest });
    return exchange(target, port, {
      method,
      manifest,
      ...(!probe.installed ? { files } : {}),
    });
  }
  return exchange(target, port, { method, manifest });
}
async function remoteRpc(target, port, argv) {
  if (!target) throw Error("SSH target is required");
  const { manifest } = bundle();
  try {
    const response = await exchange(target, port, {
      method: "rpc",
      manifest,
      argv,
    });
    return { target, port: port || null, ...response };
  } catch (error) {
    // An error during transport may occur after remote submission. Never
    // silently retry a different key or give a false failure confirmation.
    if (!error.known && argv[0] === "bot" && argv[1] === "start")
      error.uncertain = true;
    throw error;
  }
}
module.exports = { remoteService, remoteRpc, runtimeFingerprint };

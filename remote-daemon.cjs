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
  "memory.cjs",
  "peers.cjs",
  "server-identity.cjs",
  "remote-channel.cjs",
  "worker.py",
  "remote-daemon.cjs",
  "remote-bootstrap.py",
  "nodes.cjs",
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
  ], true);
  args[args.indexOf("-tt")] = "-T";
  return new Promise((resolve, reject) => {
    const child = execFile(
      bin,
      args,
      {
        timeout: payload.method==="upgrade"?105000:35000,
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
async function remoteService(method, target, port, expectedInstallNode = undefined) {
  if (!target) throw Error("SSH target is required");
  if (!["start", "status", "stop"].includes(method))
    throw Error("Unsupported remote service method");
  const { files, manifest } = bundle();
  // Repeat connects send only the manifest, not the executable bundle.
  if (method === "start") {
    const installGuard=expectedInstallNode===undefined?{}:{expectedInstallNode};
    const probe = await exchange(target, port, { method: "probe", manifest, ...installGuard });
    return exchange(target, port, {
      method,
      manifest,
      ...installGuard,
      ...(!probe.installed ? { files } : {}),
    });
  }
  return exchange(target, port, { method, manifest });
}
async function remoteMaintenance(target,port,nodeId,upgrade=false){
  const {files,manifest}=bundle();
  return exchange(target,port,{method:upgrade?"upgrade":"inspect-version",manifest,expectedNode:nodeId,
    ...(upgrade?{files,authorized:true}:{})});
}
async function remoteRpc(target, port, argv, expectedNode) {
  if (!target) throw Error("SSH target is required");
  const { manifest } = bundle();
  try {
    const response = await exchange(target, port, {
      method: "rpc",
      manifest,
      argv,
      expectedNode,
    });
    return { target, port: port || null, ...response };
  } catch (error) {
    // An error during transport may occur after remote submission. Never
    // silently retry a different key or give a false failure confirmation.
    if (
      !error.known &&
      ["bot", "worker"].includes(argv[0]) &&
      argv[1] === "start"
    )
      error.uncertain = true;
    throw error;
  }
}
// Only the owner-bound node, remote Bot ID, worktree and SHA are used.
// The parent controls the task body, not routing or verification argv.
function executeRemote(record, _parent, api, limits = {}) {
  const b = record.remoteBinding;
  const d = Date.now() + (limits.totalMs ?? 5 * 60 * 1000);
  let cancelled = false,
    attempted = false,
    admitted = false,
    uncertainSubmission = false;
  const call = (args) =>
    remoteRpc(b.target, b.port, args, b.nodeId).then((r) => r.result);
  const delay = () => new Promise((resolve) => setTimeout(resolve, 500));
  const request = {
    id: record.id,
    recipientId: b.botId,
    root: b.root,
    base: b.base,
    body: record.body,
    checkArgv: record.checkArgv,
  };
  const done = (async () => {
    let lastError;
    while (Date.now() < d) {
      if (cancelled && !attempted) {
        api.record(
          record.id,
          null,
          "Cancelled before remote dispatch",
          null,
          "cancelled",
        );
        return;
      }
      try {
        if (!admitted && !cancelled) {
          attempted = true;
          const ack = await call([
            "worker",
            "start",
            "--job-json=" + JSON.stringify(request),
          ]);
          if (ack.id !== record.id) throw Error("Remote request ID mismatch");
          admitted = true;
        }
        if (cancelled) await call(["worker", "cancel", record.id]);
        const job = await call(["worker", "get", record.id]);
        if (job.id !== record.id) throw Error("Remote request ID mismatch");
        admitted = true;
        if (["running", "cancelling"].includes(job.state)) {
          await delay();
          continue;
        }
        if (job.state === "completed") {
          const r = job.result;
          if (
            !r ||
            r.base !== b.base ||
            r.checkExitCode !== 0 ||
            r.workerExitCode !== 0 ||
            !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(r.head || "") ||
            !/^[\w-]{1,100}$/.test(r.childTaskId || "") ||
            JSON.stringify(r.checkArgv) !== JSON.stringify(record.checkArgv) ||
            typeof r.diff !== "string" ||
            createHash("sha256").update(r.diff).digest("hex") !== r.diffSha256
          ) {
            api.record(
              record.id,
              null,
              "Remote result failed evidence validation; reconcile job " +
                record.id,
              null,
              "unknown",
            );
            return;
          }
          api.record(
            record.id,
            {
              ...r,
              nodeId: b.nodeId,
              remoteBotId: b.botId,
              remoteJobId: record.id,
            },
            null,
            null,
          );
        } else {
          api.record(
            record.id,
            job.result
              ? { ...job.result, nodeId: b.nodeId, remoteJobId: record.id }
              : null,
            job.error || "Remote job " + job.state,
            null,
            ["failed", "cancelled", "unknown"].includes(job.state)
              ? job.state
              : "unknown",
          );
        }
        return;
      } catch (error) {
        lastError = error;
        if (attempted && (!error.known || error.uncertain))
          uncertainSubmission = true;
        // Definitive rejection before an admission (e.g. host version, base or
        // identity mismatch) is a failure. After uncertain transport or admission
        // reconcile by the SAME id and never resubmit a different request.
        if (
          !admitted &&
          !uncertainSubmission &&
          !cancelled &&
          error.known &&
          !error.uncertain
        ) {
          api.record(record.id, null, error.message, null, "failed");
          return;
        }
        await delay();
      }
    }
    api.record(
      record.id,
      null,
      "Remote outcome unconfirmed; reconcile job " +
        record.id +
        " before retry" +
        (lastError ? ": " + lastError.message : ""),
      null,
      "unknown",
    );
  })();
  return {
    id: record.id,
    done,
    cancel() {
      cancelled = true;
    },
  };
}
module.exports = {
  remoteMaintenance,
  remoteService,
  remoteRpc,
  runtimeManifest:()=>bundle().manifest,
  runtimeFingerprint,
  executeRemote,
};

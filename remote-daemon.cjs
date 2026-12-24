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
// Frozen exact published 2.0.18 runtime (b8b9f27). Only this known
// predecessor is eligible for the separate read-only maintenance proof;
// the ordinary current-runtime channel never negotiates a downgrade.
const PRIOR_218=Object.freeze({
  version:"2.0.18",
  runtime:"2c8358a2e96be21c676d6f10071f10ad4f65b4f21f537a9254d86395008860b2",
  manifest:Object.freeze({
  "backend.cjs": "51df154d0d19c5de1187572c3346ae1a0fb275fd7a73c3590585b7459ee6410b",
  "bots.cjs": "9449af89354f439ab1692af4239df2f94fa6b68b4014888a0f774cf6e0017b34",
  "cli.cjs": "7a182b7564f3a4d0d11bf3db0568db39b85de82c2241c1ea50640f93a89fd06c",
  "daemon.cjs": "8ac57717aba2be93ceaddcd76d0c692d5a614ffe22b25f7b56640364fad6d6a8",
  "daemon-client.cjs": "52ca7900c712819d05b4618af5c43216ae997da5922fac77e148ec66fa125133",
  "delegations.cjs": "da83e1662187bb77647425794703e6430ba75fdb7a724104d7313fb078ea53fa",
  "local.cjs": "25271b5174493ad5d648d30479b69d5df4ce04403c70796ceaf1d1bdd38921b9",
  "service.cjs": "6ba0beda5820f846413e41f371cbf21cd13a1df2f39c7340033afa324cee40c7",
  "memory.cjs": "569351ee9074a512e785dddbcc679d5193d6ec959cb3fc9d90d7c4c2ca94c68c",
  "peers.cjs": "e65748cafa3d72bf7b3c907dd575fcb6740ce45e1fc7677fdb10913fe93d6aeb",
  "server-identity.cjs": "d3138c38bae46b6823575b69688677531bff3f2140438a7ca09d8a46ae6912da",
  "remote-channel.cjs": "f059a6c597e726a1c8dc7702d56671e27b1de5dbe4c714c0e901711610db95c4",
  "worker.py": "634e23eccb6b785bf3f9382a88b434c6b19ba5c3d86a9cd96c3bf0703ad12e2c",
  "remote-daemon.cjs": "f9b88f3bb35815c749e0ddb0d9810864cddd6ccb7c6279bd599e3a939a593ebf",
  "remote-bootstrap.py": "18089acb6d10d7447339e65a918cbf5332292c6d30189d41c68a868280c4b2ed",
  "nodes.cjs": "6d457003fe856a01e7eeec9bba2ec4a619cb514c9a2b26d98aeb91505f1ee406"
}),
  capabilities:Object.freeze(["node.info", "primary.desktopCatalog", "primary.desktopTaskCreate", "primary.desktopView", "primary.queueEnqueue", "primary.queueResume", "primary.queueStop", "primary.queueWithdraw", "server.status", "workspace.inspect"])
});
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
  PRIOR_218,
  executeRemote,
};

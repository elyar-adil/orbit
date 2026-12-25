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
// Local release catalogue: exact published byte manifests, not a claimed
// version or an executable bundle supplied by the remote. Deltas below
// reconstruct the full earlier release manifests; fingerprints are exact.
const UPGRADE_219_220_CAPABILITIES=Object.freeze(["maintenance.candidateStage","maintenance.candidateStatus","maintenance.release","maintenance.seal","maintenance.status","node.info","peer.delivery","peer.deliveryReceipt","peer.desktopActivate","peer.desktopAuthorize","peer.desktopGet","peer.desktopOffer","peer.desktopOutbox","peer.desktopRevoke","peer.desktopRoutes","primary.desktopCatalog","primary.desktopTaskCreate","primary.desktopView","primary.queueEnqueue","primary.queueResume","primary.queueStop","primary.queueWithdraw","primary.taskStateHistory","server.status","workspace.inspect"]);
const PRIOR_219=Object.freeze({
  version:"2.0.19",sourceRevision:"f63730d58b477d97e971bc958d40fba061210755",
  runtime:"398eaf8ffb9d3d65b7d3b63b3d3c375a90d14a73a2a59e58ab98d24507cb1198",
  manifest:Object.freeze({...PRIOR_218.manifest,
    "backend.cjs":"de9191f99a3dac0181e3ada63781cdeb8a8035a07eb43017d9fa63b88ede316c",
    "cli.cjs":"e71707a1ec28da796a88e285ca4801f0fc052d4017ccd98de1b92153f9b2af7e",
    "daemon.cjs":"5aaeea9f94bd74be15928f19239fd23a18475298a15c958eaf9bc8df9c6b8abd",
    "peers.cjs":"9a59b96eee7a13f54ef091ff0c1c57a4ab8060100cced392b3b172b2cf4293f9",
    "remote-channel.cjs":"3f6297647cc925391021d132517bbebafb5dfeeb6cd259fe5a12b5c0041b5fd3",
    "remote-daemon.cjs":"0b2701421ab642c5926519ac9125f0e38d22542926546592dac7ab42bf848d90",
    "server-identity.cjs":"c410bad41c2a941f4393dbb9c1409dd273a4a7f6135db517c661fe0917332ff1",
    "service.cjs":"5efefa640c7ef82bdceaaa786617906bca0b08e80e8be0c56102b4ef7488b2ff"
  }),
  capabilities:UPGRADE_219_220_CAPABILITIES
});
const PRIOR_220=Object.freeze({
  version:"2.0.20",sourceRevision:"f1cd9cf34c26e5388ae241cf0ac2bbdd2ab1aa02",
  runtime:"d796416730e22bb434c120e93f3ffa8bdcff3a2cb75c1f9bbcba469a4a0aefd8",
  manifest:Object.freeze({...PRIOR_219.manifest,
    "daemon-client.cjs":"31d9f28079c0c722f9804bc9ad260d1deefd1977b8155511e12ba8efe4387cc4",
    "daemon.cjs":"17e9d85eb14d6f94b5be8fad2708b43304ee347d9a8eac3e638c087fefba0abb",
    "service.cjs":"228f085d7693d70d87bfc32e9f4b7c85143d0a50913f86feecae0ef034a5d288"
  }),
  capabilities:UPGRADE_219_220_CAPABILITIES
});
// Public v2.0.21-preview.22 tag; only service.cjs changed from 2.0.20.
const PRIOR_221=Object.freeze({
  version:"2.0.21",sourceRevision:"3cc670415e28fec4700f5dc6589136df45fe9603",
  runtime:"71d2e5dce44d7736054bece4fad85bd33890f5c1f1dc4a38589b846d8153f0c8",
  manifest:Object.freeze({...PRIOR_220.manifest,
    "service.cjs":"a1cbfca14b985ea78309d00072b685dee1b0fba54feaa199f162f6bcc3c524d4"
  }),capabilities:UPGRADE_219_220_CAPABILITIES
});
const KNOWN_UPGRADE_RELEASES=Object.freeze([PRIOR_218,PRIOR_219,PRIOR_220,PRIOR_221]);
const knownUpgradeRuntime=runtime=>KNOWN_UPGRADE_RELEASES.find(r=>r.runtime===runtime)||null;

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
// Inactive candidate staging only. Do not execute, promote, replace or
// authorize an upgrade from this receipt. Called under the authoritative
// sealed epoch transaction; no DB or active runtime writes occur here.
const MAX_CANDIDATE_BYTES=350*1024,MAX_RETAINED_CANDIDATES=8;
const sha256=bytes=>createHash("sha256").update(bytes).digest("hex");
const candidateHex=s=>typeof s==="string"&&/^[a-f0-9]{64}$/.test(s);
const revisionHex=s=>typeof s==="string"&&/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(s);
const candidateKey=s=>typeof s==="string"&&/^[\w.-]{1,160}$/.test(s);
const candidateId=s=>typeof s==="string"&&/^[a-f0-9-]{36}$/.test(s);
const exactKeys=(o,keys)=>!!o&&typeof o==="object"&&!Array.isArray(o)&&
  JSON.stringify(Object.keys(o).sort())===JSON.stringify([...keys].sort());
function privateCandidateDir(dir,create=false){
  if(create){try{fs.mkdirSync(dir,{mode:0o700});}catch(e){if(e.code!=="EEXIST")throw e;}}
  const st=fs.lstatSync(dir);
  if(!st.isDirectory()||st.uid!==process.getuid()||(st.mode&0o777)!==0o700)
    throw Error("Unsafe private candidate directory");
  return st;
}
function syncCandidateDir(dir){const fd=fs.openSync(dir,fs.constants.O_RDONLY|fs.constants.O_DIRECTORY|fs.constants.O_NOFOLLOW);try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}}
function candidateFile(dir,name,max){
  const fd=fs.openSync(path.join(dir,name),fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
  try{
    const st=fs.fstatSync(fd);
    if(!st.isFile()||st.uid!==process.getuid()||(st.mode&0o777)!==0o600||st.nlink!==1||st.size>max)
      throw Error("Unsafe staged candidate file");
    const raw=Buffer.alloc(st.size+1);let read=0,n;
    while(read<raw.length&&(n=fs.readSync(fd,raw,read,raw.length-read,null))>0)read+=n;
    if(read!==st.size||fs.fstatSync(fd).size!==st.size)throw Error("Staged candidate changed during verification");
    return raw.subarray(0,read);
  }finally{fs.closeSync(fd);}
}
function writeCandidateFile(dir,name,bytes){
  const fd=fs.openSync(path.join(dir,name),fs.constants.O_WRONLY|fs.constants.O_CREAT|fs.constants.O_EXCL|fs.constants.O_NOFOLLOW,0o600);
  try{fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
}
function normalizedCandidateManifest(manifest){
  if(!exactKeys(manifest,names)||Object.values(manifest).some(x=>!candidateHex(x)))
    throw Error("Candidate requires the complete fixed runtime file manifest");
  return Object.fromEntries([...names].sort().map(k=>[k,manifest[k]]));
}
function candidateMetadata(data,scope){
  const manifest=normalizedCandidateManifest(data.manifest);
  if(!candidateKey(data.key)||!revisionHex(data.sourceRevision)||!candidateHex(data.candidateRuntime)||
      runtimeFingerprint(manifest)!==data.candidateRuntime||data.candidateRuntime===scope.runtime)
    throw Error("Candidate manifest/runtime, declared source revision or durable intent mismatch");
  return {version:1,epochId:scope.epochId,nodeId:scope.nodeId,runtime:scope.runtime,
    serverFingerprint:scope.serverFingerprint,key:data.key,sourceRevision:data.sourceRevision,
    candidateRuntime:data.candidateRuntime,manifest};
}
function candidateReport(meta){
  return {state:"validated-inactive",...meta,executed:false,upgradeSupported:false,quiescenceVerified:false};
}
function checkCandidate(dir,scope,expected){
  privateCandidateDir(dir);
  if(!exactKeys(Object.fromEntries(fs.readdirSync(dir).map(k=>[k,1])),[...names,"candidate.json"]))
    throw Error("Staged candidate file inventory mismatch");
  const raw=JSON.parse(candidateFile(dir,"candidate.json",16*1024).toString("utf8"));
  const meta=candidateMetadata(raw,scope);
  if(!exactKeys(raw,Object.keys(meta))||JSON.stringify(raw)!==JSON.stringify(meta)||
    (expected&&JSON.stringify(expected)!==JSON.stringify(meta)))
    throw Error("Staged candidate metadata/epoch/intent mismatch; retain for inspection");
  let total=0;
  for(const name of names){
    const bytes=candidateFile(dir,name,MAX_CANDIDATE_BYTES);total+=bytes.length;
    if(total>MAX_CANDIDATE_BYTES||sha256(bytes)!==meta.manifest[name])
      throw Error("Staged candidate checksum/size mismatch; retain for inspection");
  }
  return candidateReport(meta);
}
function stagedCandidate(method,data,scope,serviceDir){
  if(process.platform!=="linux")throw Error("Candidate staging is supported only on current Linux SSH Server");
  if(!candidateId(scope.epochId)||!candidateId(scope.nodeId)||!candidateHex(scope.runtime)||!candidateHex(scope.serverFingerprint))
    throw Error("Invalid exact candidate scope");
  const base=path.dirname(path.resolve(serviceDir));
  privateCandidateDir(base);
  const root=path.join(base,"maintenance-candidates"),final=path.join(root,scope.epochId),marker=scope.epochId+".intent.json";
  const exists=p=>{try{fs.lstatSync(p);return true;}catch(e){if(e.code==="ENOENT")return false;throw e;}};
  if(!exists(root)&&method==="maintenance.candidateStatus")return {state:"absent",...scope,upgradeSupported:false,quiescenceVerified:false};
  privateCandidateDir(root,method==="maintenance.candidateStage");
  const entries=fs.readdirSync(root);
  const present=()=>exists(final)||exists(path.join(root,marker));
  function committed(expected){
    // The separate, immutable intent receipt is written only after the
    // complete inactive directory was validated and fsynced. A crash or
    // missing half is unconfirmed, not permission to overwrite/recreate.
    if(!exists(final)||!exists(path.join(root,marker)))
      throw Error("Incomplete inactive candidate intent/stage retained; reconcile explicitly");
    const report=checkCandidate(final,scope,expected);
    const meta=candidateMetadata(report,scope);
    const markerBytes=candidateFile(root,marker,16*1024);
    if(!markerBytes.equals(Buffer.from(JSON.stringify(meta))))
      throw Error("Inactive candidate durable intent checksum mismatch; retain for inspection");
    return report;
  }
  if(method==="maintenance.candidateStatus")
    return present()?committed():{state:"absent",...scope,upgradeSupported:false,quiescenceVerified:false};
  if(method!=="maintenance.candidateStage")throw Error("Unsupported candidate operation");
  const meta=candidateMetadata(data,scope);
  if(!exactKeys(data.files,names)||Object.values(data.files).some(v=>typeof v!=="string"))
    throw Error("Candidate file inventory mismatch");
  let total=0;
  const payload={};
  for(const name of names){
    const text=data.files[name],bytes=Buffer.from(text,"utf8");
    if(bytes.toString("utf8")!==text)throw Error("Candidate requires exact valid UTF-8 bytes");
    total+=bytes.length;if(total>MAX_CANDIDATE_BYTES)throw Error("Candidate exceeds bounded bundle size");
    payload[name]=bytes;
  }
  // Exact replay checks the incoming bytes as well as the committed directory.
  if(present()){
    if(names.some(k=>sha256(payload[k])!==meta.manifest[k]))throw Error("Candidate replay checksum mismatch");
    return committed(meta);
  }
  if(entries.some(n=>!candidateId(n)&&!candidateId(n.replace(/\.intent\.json$/,"")))||
     new Set(entries.map(n=>n.replace(/\.intent\.json$/,""))).size>=MAX_RETAINED_CANDIDATES)
    throw Error("Retained or interrupted candidate staging requires explicit inspection; no cleanup");
  // Exclusive mkdir cannot replace even an empty pre-existing directory.
  // Readers share the DB admission lock, and the metadata commit marker is
  // written last. Crash-interrupted directories are retained and fail check.
  fs.mkdirSync(final,{mode:0o700});
  const stage=final,st=privateCandidateDir(stage);
  let published=false;
  try{
    for(const name of names){
      if(sha256(payload[name])!==meta.manifest[name])throw Error("Candidate file checksum mismatch: "+name);
      writeCandidateFile(stage,name,payload[name]);
    }
    writeCandidateFile(stage,"candidate.json",Buffer.from(JSON.stringify(meta)));
    published=true;
    checkCandidate(stage,scope,meta);
    syncCandidateDir(stage);syncCandidateDir(root);
    writeCandidateFile(root,marker,Buffer.from(JSON.stringify(meta)));
    syncCandidateDir(root);
    return committed(meta);
  }catch(error){
    // Only our own private, unpromoted temporary stage is disposable.
    // A committed directory or an uncertain/external path is never removed.
    if(!published&&exists(stage)){
      const now=fs.lstatSync(stage);
      if(now.dev===st.dev&&now.ino===st.ino&&now.isDirectory()){
        fs.rmSync(stage,{recursive:true,force:false});syncCandidateDir(root);
      }
    }
    if(published)throw Object.assign(Error("Candidate staging may be committed; inspect exact epoch and intent"),{uncertain:true});
    throw error;
  }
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
async function inspectInstalledRuntime(target,port,nodeId){
  // This observation is deliberately not authenticated by the Uwa key. Use
  // only to select a local exact release; never as evidence of health/trust.
  const value=await exchange(target,port,{method:"inspect-installed",manifest:bundle().manifest,expectedNode:nodeId});
  if(value?.nodeId!==nodeId||!["observed","missing","unknown-inventory","interrupted"].includes(value.state)||
     (value.state==="observed"?!candidateHex(value.runtime):Object.hasOwn(value,"runtime")))
    throw Error("Invalid installed runtime observation");
  return value;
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
  inspectInstalledRuntime,
  knownUpgradeRuntime,
  remoteService,
  remoteRpc,
  runtimeManifest:()=>bundle().manifest,
  runtimeFingerprint,
  stagedCandidate,
  PRIOR_218,
  executeRemote,
};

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
// Closed, exact published predecessor catalogue. Compact fixed file-index
// deltas reconstruct the original immutable ordered hexadecimal manifests.
function H(s){
  if(typeof s!=="string"||! /^[A-Za-z0-9_-]{43}$/.test(s))throw Error("Invalid catalogue digest");
  const b=Buffer.from(s,"base64url");
  if(b.length!==32||b.toString("base64url")!==s)throw Error("Noncanonical catalogue digest");
  return b.toString("hex");
}
function M(base,rows,runtime){
  const manifest={...base},seen=new Set();
  if(!Array.isArray(rows)||rows.length>names.length)throw Error("Invalid catalogue delta");
  for(const row of rows){
    if(!Array.isArray(row)||row.length!==2)throw Error("Invalid catalogue row");
    const [i,value]=row;
    if(!Number.isInteger(i)||i<0||i>=names.length||seen.has(i))throw Error("Invalid catalogue file index");
    seen.add(i);manifest[names[i]]=H(value);
  }
  if(JSON.stringify(Object.keys(manifest))!==JSON.stringify(names)||runtimeFingerprint(manifest)!==runtime)
    throw Error("Catalogue exact inventory/runtime mismatch");
  return Object.freeze(manifest);
}
const LEGACY_218_CAPS=Object.freeze(["node.info","primary.desktopCatalog","primary.desktopTaskCreate","primary.desktopView","primary.queueEnqueue","primary.queueResume","primary.queueStop","primary.queueWithdraw","server.status","workspace.inspect"]);
const UPGRADE_219_220_CAPABILITIES=Object.freeze(["maintenance.candidateStage","maintenance.candidateStatus","maintenance.release","maintenance.seal","maintenance.status","node.info","peer.delivery","peer.deliveryReceipt","peer.desktopActivate","peer.desktopAuthorize","peer.desktopGet","peer.desktopOffer","peer.desktopOutbox","peer.desktopRevoke","peer.desktopRoutes","primary.desktopCatalog","primary.desktopTaskCreate","primary.desktopView","primary.queueEnqueue","primary.queueResume","primary.queueStop","primary.queueWithdraw","primary.taskStateHistory","server.status","workspace.inspect"]);
const UPGRADE_223_CAPABILITIES=Object.freeze([...UPGRADE_219_220_CAPABILITIES,"primary.queueMove","primary.queueMutationReceipt"].sort());
const R0=H("LINYoulr4hxnbW8QBx8QrU9ltPIfU3qSVNhjlQCIYLI");
const PRIOR_218=Object.freeze({version:"2.0.18",runtime:R0,manifest:M({},[
    [0,"Ud8VTQ0Zxd4Rh1csM0auGg-ydf16c8NZBYW3RZ7mQQs"],
    [1,"lEmviTVPQ5qxaSr0I53y-U-mtotAFIiKD3dM9uABezQ"],
    [2,"ehgrdWTzpNDRG_PbBWjbObhd6CwiQcHqUGQPk6if0Gw"],
    [3,"isV3F6uivpPOrdzXbQxpLVphT_4isl97VmQDZPrW1qg"],
    [4,"Usp5AMcSgZ0FtGGK9cQyFq6ZfaWSL6x34UjsZvoSUTM"],
    [5,"2oPhZiGHu3dkdCV5RwPmQwunX9t6ckEE1zE_sHjqU_o"],
    [6,"JScbUXRJOtXWSNMEebadXfTOBEA8cHls6vHRvdOJIbk"],
    [7,"a6C-2lgg-EZBPkHzccvyHNE6HfLznHNAAzr6MkzuQMc"],
    [8,"VpNR7pB0pRLnhd3bzGedUZPW7JWcs_ydkNfEwsqUxow"],
    [9,"5ldIyvo9cr97PJB91XX8tnQM5F4fx2d_2xCRP-k9aus"],
    [10,"0xOMOLrka2gjV1tpaIZ3Uxv_PyFAQ4p8oJ2KRq5pEto"],
    [11,"8FmmxZfnJqHI3HcC1WZx4nsd5dvkxxTA6QFxFhDblcQ"],
    [12,"Y04j7MtreFvz-TgqiLQ0xrGbpcPYapzZbDvwcDrRLiw"],
    [13,"-biPO7NYFcdJ4N2w2YEIZM3dbMt8Ynm9WZ46k5pZPr8"],
    [14,"GAiay20Q10RzOeZakYy_UzIpLG0wGJ1BxoqGgoDEsu0"],
    [15,"bUVwA_6FagHn7uybui7EphnLUUyaKybZiuuRUF8e5AY"],
  ],R0),capabilities:LEGACY_218_CAPS});
const R1=H("OY6vj_udPWW307Y7PTw3WpDRSnOipZ5Yq5jSRQfLEZg");
const PRIOR_219=Object.freeze({version:"2.0.19",sourceRevision:"f63730d58b477d97e971bc958d40fba061210755",runtime:R1,manifest:M(PRIOR_218.manifest,[
    [0,"3pGR-Zo9rAGB462mN4HN64qANaB-tDAX2fpjuI7eMWw"],
    [2,"5xcHoewo2nlqiOKFykgB8PwFLUAXzNmN4bkhU_myr34"],
    [3,"Wq7qn5S9dL4Vko8ZI5_SOhhHUpihXJWOr5vI35xrir0"],
    [7,"Xv76ZAx--Cvc6qp4ZheQa8oLCOgOi-DFYQK073SIsv8"],
    [9,"mlm5bu56E_VO8JH_DBxXpKuAYBAMztOSs7Fyss9Ck_k"],
    [10,"xBC61BwqlB9Dk9u5wUCd0nOkp_YTXbUXxmH-CRczL_E"],
    [11,"P2KXZHzJJTkQIdEyUXu-uvtd_uts0ln-WhK1wAQbX9M"],
    [13,"CycBQhq2QsWSZRmskSXw440iVCkmVGWS2serQr-EjZA"],
  ],R1),capabilities:UPGRADE_219_220_CAPABILITIES});
const R2=H("15ZBZzDiK7Q0wSDpPz_6i9z_Oiy3XB-bvLpGmkoK79g");
const PRIOR_220=Object.freeze({version:"2.0.20",sourceRevision:"f1cd9cf34c26e5388ae241cf0ac2bbdd2ab1aa02",runtime:R2,manifest:M(PRIOR_219.manifest,[
    [3,"F-nYXrFNb5S1vo-tJwi0MwTuNH2ajqw-Y4wIf--6Crs"],
    [4,"MdnygHnAxyL5gEvJrSYNHe79GXe4FVUR4Suo7-Q4fMQ"],
    [7,"Io8IXXaT1w2Hv8Mun0t8hRQ9ClCRP4b-7K4O8DSl0og"],
  ],R2),capabilities:UPGRADE_219_220_CAPABILITIES});
const R3=H("cdLl3ORNdzYFS-zk-thb0ziQ9cHx3Eo4WJuEbYFT8Mg");
const PRIOR_221=Object.freeze({version:"2.0.21",sourceRevision:"3cc670415e28fec4700f5dc6589136df45fe9603",runtime:R3,manifest:M(PRIOR_220.manifest,[
    [7,"ocv8oUuYXqeDCdAAcraF3uGw-6VP6qGZ8WL2vMPFJNQ"],
  ],R3),capabilities:UPGRADE_219_220_CAPABILITIES});
const R4=H("98KkbO4GUGEdYRT2yo8uGFfridxvdI1dRCrVfg1zEVA");
const PRIOR_222=Object.freeze({version:"2.0.22",sourceRevision:"c75931d66e8c469fba3e359abcf010123cc873ea",runtime:R4,manifest:M(PRIOR_221.manifest,[
    [0,"Wc5ira0X_C01helU9ayE8NdnBdoxxm9Z3mI7vRRP6mI"],
    [11,"6ZUthHi6YUoVwMmgxmyjiG5mOofqp-rkpp3lacyHGk8"],
    [13,"6REKsKPjITQTDhnOMpurOwxAEkM6loTOVwVk6bSrHb0"],
    [14,"IhzS1V4edxeN3jjWDMQKNVaTtJqKe24t_lNKGguw060"],
  ],R4),capabilities:UPGRADE_219_220_CAPABILITIES});
const R5=H("6_7r7CPjVYzzJ56p8d2YZUaaXeD-Gu8xxupjOUIwTII");
const PRIOR_223=Object.freeze({version:"2.0.23",sourceRevision:"0548c67d69b4138b20a7b9ae8c3188d16c09b24a",runtime:R5,packageVariant:"canonical-mac-linux",manifest:M(PRIOR_222.manifest,[
    [0,"a1-L6vMAU3NNoP6VmIT4WEx0RMxGhbgrqnDmR7_wbhM"],
    [2,"kSZbzbY9NABQBr84RHrTtgEJu_fQeMb73D7ziQMU-nE"],
    [7,"Vh8cYK7XYryYw8JhN1oQso-78SSBWpuzmUijG44hH88"],
    [10,"dESFVprejk19N4KspYNWchGvvZBUqCf2vE8vOUMxq9c"],
    [11,"-gSHyTJAORZqtTD92sVxKQwJJMIsWfhRcfwyxLEBC6o"],
    [13,"rAAIccf_2svZhB_Kn8p3aKjZKn8IrTz1Vq2sGR6M8ug"],
    [14,"bubxSl4TNGgMZNkxjowQ10zsgTr9Zbhcz-n64q605FQ"],
  ],R5),capabilities:UPGRADE_223_CAPABILITIES});
const R6=H("LNJLiLQJsLYNw2bX5nkteCOJmkvMlSAg3XAqFQ68RRE");
const PRIOR_223_WINDOWS=Object.freeze({version:"2.0.23",sourceRevision:"0548c67d69b4138b20a7b9ae8c3188d16c09b24a",runtime:R6,packageVariant:"windows-crlf",packageSha256:H("h3d66SA89ks6nU9XIowpME_tnfoC9HdHC9AOP8xSNXU"),manifest:M(PRIOR_223.manifest,[
    [0,"FzzszyX9DoeyvNlDw8i7zAsVSv2HyPIt_kSvj1quBi0"],
    [1,"tEZNvmgtwq5wNssfKv3EEXaGWRFCdMAJfHeTpu0Bkz4"],
    [2,"TiKNo4TYh6H7-8hEJa_jjH_yQ6W4Yul3_oQ3eee6L74"],
    [3,"Me1OFsNQpOpVt_lwvtqzoVGX75BP_1H8ME6EyXwHmcs"],
    [4,"mwMqJMnZxr5nmQVnuSf137dSTDDuYU8-nIc1db2BhkQ"],
    [5,"M5mDLgbYo-gyq5fBFEIZxo5A0iHXGi-vEzg7zQA1EcM"],
    [6,"hAtFHebUmuXOMb-fF_FVvzd5LKzwDxGzQAEhERCzS64"],
    [7,"JeOV96KQVDCgj1Hn4Dwut29-w1IBAdOsfFx1xGBPRpk"],
    [8,"xJ9zJuUBf567uuuu24tGvLarVf3NxuBL70V_vX2bDjI"],
    [9,"kwJL-paitmcHvwJaD9v42qhqQvSId-ILJVMz9yka2Lc"],
    [10,"OjbKDjOVIvdZEi9TkfB5sc6n3bZhw_j0N3lqIOEtYKk"],
    [11,"AsoVBeCAMMQp28nceP9GcBeNgxeTqZiGyVn_oaI5dSM"],
    [12,"IU4NpFmGCLI06K3zXnAADgDr413piaOC7qqdV2lzaKg"],
    [13,"kpd3IqkuAtIRBK7QTz4DyjNip2YLbU_N2MGd3tqp19Y"],
    [14,"qc4joi690GeFXg0CcxANw6xbh8AaPkkp2IhdZ6WSHYo"],
    [15,"V2VIXBFknb3z3x-L2YRCh6LMK1W8TxFo5fYgY7KykX4"],
  ],R6),capabilities:UPGRADE_223_CAPABILITIES});
const R7=H("zkWc_zyk6fZ9WWpDIKSo45pO4aSlBe49B64DBuW3j9w");
const PRIOR_224=Object.freeze({version:"2.0.24",sourceRevision:"7643d5c6b1e2470007bf7be2e7e2ee8d2c5ee21d",runtime:R7,manifest:M(PRIOR_223.manifest,[
    [13,"k3GZgO4-VnHNfJsA04w6tiTFe-oJgL0ligV0KTzlmUY"],
  ],R7),capabilities:UPGRADE_223_CAPABILITIES});
const KNOWN_UPGRADE_RELEASES=Object.freeze([PRIOR_218,PRIOR_219,PRIOR_220,PRIOR_221,PRIOR_222,PRIOR_223,PRIOR_223_WINDOWS,PRIOR_224]);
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
// Inactive transfer storage primitive. No current channel/CLI/service dispatch
// uses this primitive until the separate enrolled signed generation + owner
// DB admission gate is implemented and reviewed. No code executes or switches;
// the existing single-frame legacy candidate limit above is unchanged.
// Keep it in this runtime file to preserve existing fixed file inventory.
const transferStore=(()=>{
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const CHUNK=32768,MAX=1048576,RETAIN=8;
const CAPABILITIES=Object.freeze(['maintenance.transferBegin','maintenance.transferChunk','maintenance.transferFinish','maintenance.transferStatus']);
const hash=b=>crypto.createHash('sha256').update(b).digest('hex'),hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x),uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(x);
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b),keys=(a,b)=>!!a&&typeof a==='object'&&!Array.isArray(a)&&same(Object.keys(a).sort(),[...b].sort());
const fail=x=>{throw Error(x)};
function dir(p){const st=fs.lstatSync(p);if(!st.isDirectory()||st.uid!==process.getuid()||(st.mode&0o777)!==0o700)fail('Unsafe private transfer directory');}
function exists(p){try{fs.lstatSync(p);return true}catch(e){if(e.code==='ENOENT')return false;throw e}}
function sync(p){const fd=fs.openSync(p,fs.constants.O_RDONLY|fs.constants.O_DIRECTORY|fs.constants.O_NOFOLLOW);try{fs.fsyncSync(fd)}finally{fs.closeSync(fd)}}
function read(p,max,links=1){const fd=fs.openSync(p,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);try{const st=fs.fstatSync(fd);if(!st.isFile()||st.uid!==process.getuid()||(st.mode&0o777)!==0o600||st.nlink!==links||st.size>max)fail('Unsafe transfer file');const b=Buffer.alloc(st.size+1);let n=0,k;while(n<b.length&&(k=fs.readSync(fd,b,n,b.length-n,null))>0)n+=k;const after=fs.fstatSync(fd);if(n!==st.size||after.size!==st.size||after.nlink!==links)fail('Transfer file changed');return b.subarray(0,n)}finally{fs.closeSync(fd)}}
// Only called inside shared owner DB transaction. Deterministic pending inode
// can reconcile exact replay only; incomplete/tampered bytes stay retained.
function immutable(d,name,bytes){
  const p=path.join(d,name),tmp=p+'.pending';dir(d);
  if(exists(p)){
    if(exists(tmp)){
      const a=fs.lstatSync(p),b=fs.lstatSync(tmp);if(a.dev!==b.dev||a.ino!==b.ino||a.nlink!==2||!read(p,bytes.length,2).equals(bytes)||!read(tmp,bytes.length,2).equals(bytes))fail('Unconfirmed pending/final pair; retain');
      fs.unlinkSync(tmp);sync(d);
    }
    if(!read(p,bytes.length).equals(bytes))fail('Immutable receipt bytes changed');return;
  }
  if(exists(tmp)){if(!read(tmp,bytes.length).equals(bytes))fail('Partial or changed pending chunk retained')}
  else {const fd=fs.openSync(tmp,fs.constants.O_WRONLY|fs.constants.O_CREAT|fs.constants.O_EXCL|fs.constants.O_NOFOLLOW,0o600);try{fs.writeFileSync(fd,bytes);fs.fsyncSync(fd)}finally{fs.closeSync(fd)};sync(d)}
  fs.linkSync(tmp,p);sync(d);
  fs.unlinkSync(tmp);sync(d);if(!read(p,bytes.length).equals(bytes))fail('Immutable publish changed');
}
function validateScope(scope){
  if(!keys(scope,['nodeId','runtime','serverFingerprint','generation','epochId'])||!uuid(scope.nodeId)||!uuid(scope.epochId)||!hex(scope.runtime)||!hex(scope.serverFingerprint)||!hex(scope.generation))fail('Invalid enrolled transfer scope');
}
function normalized(input,scope,names){
  validateScope(scope);
  if(!keys(input,['key','sourceRevision','candidateRuntime','files'])||typeof input.key!=='string'||!/^[\w.-]{1,160}$/.test(input.key)||!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(input.sourceRevision)||!hex(input.candidateRuntime)||input.candidateRuntime===scope.runtime||!keys(input.files,names))fail('Invalid transfer intent');
  let total=0,count=0;const files={};
  for(const name of [...names].sort()){
    if(!/^[a-z][a-z0-9.-]{1,80}$/.test(name)||name.includes('..'))fail('Fixed filename invalid');
    const f=input.files[name];if(!keys(f,['size','sha256','chunks'])||!Number.isSafeInteger(f.size)||f.size<0||f.size>MAX||!hex(f.sha256)||!Array.isArray(f.chunks)||f.chunks.length!==Math.ceil(f.size/CHUNK)||!f.chunks.every(hex))fail('Invalid expected file/chunk lengths or hashes');
    total+=f.size;count+=f.chunks.length;if(total>MAX||count>Math.ceil(MAX/CHUNK)+names.length)fail('Transfer quota exceeded');
    files[name]={size:f.size,sha256:f.sha256,chunks:[...f.chunks]};
  }
  const digest=hash(JSON.stringify(Object.entries(files).map(([k,v])=>[k,v.sha256])));if(digest!==input.candidateRuntime)fail('Candidate runtime digest mismatch');
  return {version:1,scope:{nodeId:scope.nodeId,runtime:scope.runtime,serverFingerprint:scope.serverFingerprint,generation:scope.generation,epochId:scope.epochId},key:input.key,sourceRevision:input.sourceRevision,candidateRuntime:digest,files};
}
function actual(root,scope,names,method,data){
  validateScope(scope);
  dir(root);const stage=path.join(root,scope.epochId);const before=fs.readdirSync(root);if(before.some(n=>!uuid(n))||before.length>RETAIN)fail('Unknown retained transfer inventory');
  // Retained intent count alone is not a byte quota if an unexplained
  // directory has appeared. Check every inert inventory, refuse foreign
  // names, links, oversized material and unexplained contents, never erase.
  for(const entry of before){
    const d=path.join(root,entry);dir(d);
    const seen=new Set();let retainedBytes=0;
    const audit=(parent,name,max)=>{
      const f=path.join(parent,name),st=fs.lstatSync(f);
      if(!st.isFile()||st.uid!==process.getuid()||(st.mode&0o777)!==0o600||st.size>max||![1,2].includes(st.nlink))
        fail("Unsafe retained transfer file");
      if(st.nlink===2){
        const twin=path.join(parent,name.endsWith(".pending")?name.slice(0,-8):name+".pending");
        if(!exists(twin))fail("Unknown retained transfer link");
        const other=fs.lstatSync(twin);
        if(other.dev!==st.dev||other.ino!==st.ino||other.nlink!==2)fail("Unknown retained transfer link");
      }
      const inode=st.dev+":"+st.ino;if(!seen.has(inode)){seen.add(inode);retainedBytes+=st.size;}
    };
    const list=fs.readdirSync(d);
    if(list.length>2*(Math.ceil(MAX/CHUNK)+names.length)+5)fail("Unknown retained transfer inventory");
    for(const name of list){
      if(name==="inactive"){
        const inactive=path.join(d,name);dir(inactive);
        const list=fs.readdirSync(inactive);
        if(list.length>2*names.length)fail("Unknown retained inactive inventory");
        for(const f of list){
          if(!names.includes(f.endsWith(".pending")?f.slice(0,-8):f))fail("Unknown retained inactive file");
          audit(inactive,f,MAX);
        }
      }else if(/^f(?:0|[1-9][0-9]*)-p(?:0|[1-9][0-9]*)\.chunk(?:\.pending)?$/.test(name))audit(d,name,CHUNK);
      else if(/^intent\.json(?:\.pending)?$/.test(name))audit(d,name,32768);
      else if(/^verified\.json(?:\.pending)?$/.test(name))audit(d,name,8192);
      else fail("Unknown retained transfer file");
    }
    if(retainedBytes>2*MAX+32768+8192)fail("Retained transfer byte quota exceeded");
  }
  const manifestPath=path.join(stage,'intent.json');
  const report=(record,state,chunks)=>({state,nonce:record.nonce,intentDigest:record.intentDigest,candidateRuntime:record.meta.candidateRuntime,chunks,executed:false,quiescenceVerified:false,upgradeSupported:false});
  if(method==='maintenance.transferBegin'){
    const meta=normalized(data,scope,names),intentDigest=hash(JSON.stringify(meta));
    if(!exists(stage)) {if(before.length>=RETAIN)fail('Retained intent quota');fs.mkdirSync(stage,{mode:0o700});sync(root);const record={meta,intentDigest,nonce:crypto.randomBytes(32).toString('hex')};immutable(stage,'intent.json',Buffer.from(JSON.stringify(record)));return report(record,'receiving',[])}
    dir(stage);if(!exists(manifestPath))fail('Interrupted begin retained');
    const current=load();if(!same(current.meta,meta)||current.intentDigest!==intentDigest)fail('Existing intent cannot be replaced');return status(current);
  }
  function load(){dir(stage);const r=JSON.parse(read(manifestPath,32768).toString('utf8'));if(!keys(r,['meta','intentDigest','nonce'])||!hex(r.nonce)||hash(JSON.stringify(r.meta))!==r.intentDigest||!same(r.meta,normalized({key:r.meta.key,sourceRevision:r.meta.sourceRevision,candidateRuntime:r.meta.candidateRuntime,files:r.meta.files},scope,names)))fail('Intent tamper or scope mismatch');return r}
  const r=load();
  if(!data||data.nonce!==r.nonce||data.intentDigest!==r.intentDigest)fail('Exact transfer nonce and intent digest required');
  function chunkName(index,part){return `f${index}-p${part}.chunk`}
  function descriptors(record){return Object.entries(record.meta.files).flatMap(([name,f],index)=>f.chunks.map((digest,part)=>({name,index,part,digest,size:Math.min(CHUNK,f.size-part*CHUNK),file:chunkName(index,part)})))}
  function scan(record,allowPending=false){
    const ds=descriptors(record),known=['intent.json','inactive','verified.json','verified.json.pending',...ds.flatMap(x=>[x.file,x.file+'.pending'])];
    const inventory=fs.readdirSync(stage);if(inventory.some(n=>!known.includes(n)))fail('Unexpected transfer file retained');
    const result=[];let pending=false;
    for(const x of ds){const p=path.join(stage,x.file),temp=p+'.pending';if(exists(temp)){pending=true;if(!allowPending)continue;else continue}if(exists(p)){const bytes=read(p,x.size);if(bytes.length!==x.size||hash(bytes)!==x.digest)fail('Committed chunk tamper');result.push([x.index,x.part,x.digest])}}
    return {result,pending,total:ds.length};
  }
  function status(record){const c=scan(record);if(exists(path.join(stage,'verified.json.pending')))return report(record,'unconfirmed',c.result);if(exists(path.join(stage,'verified.json'))){if(c.pending||c.result.length!==c.total)fail('Verified candidate chunk inventory changed');verifyInactive(record);return report(record,'verified-inactive',c.result)}return report(record,c.pending||exists(path.join(stage,'inactive'))?'unconfirmed':'receiving',c.result)}
  function receiptBytes(record){return Buffer.from(JSON.stringify({intentDigest:record.intentDigest,nonce:record.nonce,candidateRuntime:record.meta.candidateRuntime}))}
  function validateInactiveFiles(record){const inactive=path.join(stage,'inactive');dir(inactive);if(!same(fs.readdirSync(inactive).sort(),Object.keys(record.meta.files).sort()))fail('Inactive file inventory mismatch');for(const [name,f] of Object.entries(record.meta.files)){const b=read(path.join(inactive,name),f.size);if(b.length!==f.size||hash(b)!==f.sha256)fail('Inactive digest/length mismatch')}}
  function verifyInactive(record){validateInactiveFiles(record);if(!read(path.join(stage,'verified.json'),8192).equals(receiptBytes(record)))fail('Inactive receipt mismatch')}
  if(method==='maintenance.transferStatus'){if(!keys(data,['nonce','intentDigest']))fail('Unexpected status field');return status(r)}
  if(method==='maintenance.transferChunk'){
    if(!keys(data,['nonce','intentDigest','index','offset','digest','bytes'])||!Number.isSafeInteger(data.index)||!Number.isSafeInteger(data.offset)||data.offset<0||data.offset%CHUNK!==0||typeof data.bytes!=='string'||data.bytes.length>Math.ceil(CHUNK/3)*4)fail('Invalid bounded chunk request');
    const x=descriptors(r).find(d=>d.index===data.index&&d.part===data.offset/CHUNK);if(!x||data.digest!==x.digest)fail('Wrong file, offset or digest');
    const b=Buffer.from(data.bytes,'base64');if(b.toString('base64')!==data.bytes||b.length!==x.size||hash(b)!==x.digest)fail('Chunk canonical bytes/size/digest mismatch');
    if(exists(path.join(stage,'verified.json.pending')))fail('Finish receipt unconfirmed; retry exact finish');
    if(exists(path.join(stage,'verified.json'))){status(r);if(!read(path.join(stage,x.file),x.size).equals(b))fail('Changed committed chunk');return report(r,'verified-inactive',[[x.index,x.part,x.digest]])}
    scan(r,true);immutable(stage,x.file,b);return report(r,'receiving',[[x.index,x.part,x.digest]]);
  }
  if(method==='maintenance.transferFinish'){
    if(!keys(data,['nonce','intentDigest']))fail('Unexpected finish field');const c=scan(r);if(c.pending||c.result.length!==c.total)fail('Transfer incomplete or unconfirmed');
    if(exists(path.join(stage,'verified.json.pending'))){validateInactiveFiles(r);immutable(stage,'verified.json',receiptBytes(r));verifyInactive(r);return report(r,'verified-inactive',c.result)}
    if(exists(path.join(stage,'verified.json'))){verifyInactive(r);return report(r,'verified-inactive',c.result)}
    const inactive=path.join(stage,'inactive');if(!exists(inactive)){fs.mkdirSync(inactive,{mode:0o700});sync(stage)}dir(inactive);
    const files=Object.entries(r.meta.files);if(fs.readdirSync(inactive).some(n=>!files.some(([name])=>n===name||n===name+'.pending')))fail('Unexpected inactive file retained');
    for(const [index,[name,f]] of files.entries()){
      const parts=f.chunks.map((_,part)=>read(path.join(stage,chunkName(index,part)),CHUNK));const b=Buffer.concat(parts);if(b.length!==f.size||hash(b)!==f.sha256||!Buffer.from(b.toString('utf8'),'utf8').equals(b))fail('Whole file byte/digest/UTF8 mismatch');immutable(inactive,name,b);
    }
    immutable(stage,'verified.json',receiptBytes(r));
    verifyInactive(r);return report(r,'verified-inactive',c.result);
  }
  fail('Unsupported transfer method; no fallback');
}
return {CAPABILITIES,validateScope,normalized,actual};
})();
const transferEnrollmentPath=serviceDir=>path.join(path.dirname(path.resolve(serviceDir)),"maintenance-enrollment-v2");
function enrolledTransfer(scope,serviceDir,leaseFD){
  const dir=transferEnrollmentPath(serviceDir);privateCandidateDir(path.dirname(dir));privateCandidateDir(dir);
  const names=fs.readdirSync(dir).sort();
  if(!exactKeys(Object.fromEntries(names.map(k=>[k,1])),["generation.json","admission.lock"]))throw Error("Invalid transfer enrollment inventory");
  const expected={protocol:2,nodeId:scope.nodeId,runtime:scope.runtime,serverFingerprint:scope.serverFingerprint,generation:scope.generation};
  const marker=candidateFile(dir,"generation.json",4096);
  if(!marker.equals(Buffer.from(JSON.stringify(expected))))throw Error("Transfer enrollment generation mismatch");
  const lock=fs.lstatSync(path.join(dir,"admission.lock"));
  if(!lock.isFile()||lock.uid!==process.getuid()||(lock.mode&0o777)!==0o600||lock.nlink!==1||lock.size!==0)throw Error("Unsafe transfer lease");
  if(leaseFD!==undefined){
    const held=fs.fstatSync(leaseFD);
    if(held.dev!==lock.dev||held.ino!==lock.ino||held.nlink!==1)throw Error("Transfer lifetime lease changed");
  }
  return expected;
}
function enrollTransfer(scope,serviceDir){
  if(process.platform!=="linux")throw Error("Transfer enrollment is Linux-only");
  const dir=transferEnrollmentPath(serviceDir);privateCandidateDir(path.dirname(dir));
  try{fs.mkdirSync(dir,{mode:0o700});}
  catch(e){if(e.code!=="EEXIST")throw e;return enrolledTransfer(scope,serviceDir);}
  // Any interrupted enrollment stays retained and cannot be guessed/recreated.
  writeCandidateFile(dir,"admission.lock",Buffer.alloc(0));
  writeCandidateFile(dir,"generation.json",Buffer.from(JSON.stringify({protocol:2,nodeId:scope.nodeId,runtime:scope.runtime,
    serverFingerprint:scope.serverFingerprint,generation:scope.generation})));
  syncCandidateDir(dir);syncCandidateDir(path.dirname(dir));
  return enrolledTransfer(scope,serviceDir);
}
function stagedTransfer(method,data,scope,serviceDir){
  if(process.platform!=="linux")throw Error("Inactive transfer storage is Linux-only");
  if(!transferStore.CAPABILITIES.includes(method))throw Error("Unsupported inactive transfer operation");
  transferStore.validateScope(scope);
  // Validate the complete intent before creating even the private storage root.
  if(method==="maintenance.transferBegin")transferStore.normalized(data,scope,names);
  const base=path.dirname(path.resolve(serviceDir)),root=path.join(base,"maintenance-transfers-v1");
  privateCandidateDir(base);
  privateCandidateDir(root,method==="maintenance.transferBegin");
  return transferStore.actual(root,scope,names,method,data);
}

function exchange(target, port, payload, verifiedBootstrap=null) {
  const script = verifiedBootstrap??fs.readFileSync(path.join(__dirname,"remote-bootstrap.py"),"utf8");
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
        maxBuffer: payload.method==="managed-proof-attest"?4096:4 * 1024 * 1024,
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
const stableManifest=Object.freeze({"launcher.py":"62a0e92aa051fb63e9d65175ee77bdd73d55bc170673af9bdf2726a49eb3c08f","lease.cjs":"e168575df42bd0998511b1dcaca22fc56f8c067afb738cb9d1ee48c1999da19f","provenance.cjs":"cd7ab875fdbf55fe34aba7294878d6ce27cbbb59bb6d09b3b1d478dfefc8062f"});
const stableLauncher="797355c5c0c7a5e5ffc72a69573266717a1cd3a28e06a3e1910b6dbbc5e000d9";
function managedAssets(){
  const file=path.join(__dirname,"managed-resources.cjs");let fd;
  try{fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0)|(fs.constants.O_NONBLOCK||0));}
  catch{throw Error("Optional verified managed proof resources unavailable");}
  const loader={exports:{}};try{
    const st=fs.fstatSync(fd),b=Buffer.alloc(16385),n=fs.readSync(fd,b,0,b.length,null);
    if(!st.isFile()||st.nlink!==1||n!==st.size||n>16384||sha256(b.subarray(0,n))!=="1906413757330cdc17573bcb8ba70ee17b4c34313a26c0912235b0a963f0d979")throw Error("Managed client loader digest mismatch");
    new Function("module","exports","require",b.subarray(0,n).toString("utf8"))(loader,loader.exports,require);
  }finally{fs.closeSync(fd);}
  const assets=loader.exports.load(__dirname);
  if(JSON.stringify(assets.manifest)!==JSON.stringify(stableManifest)||assets.launcher!==stableLauncher)
    throw Error("Managed package differs from independent runtime pins");
  return assets;
}
async function managedProofService(method,target,port,generation){
  if(!target||!candidateHex(generation)||!["install","status","stop","key"].includes(method))
    throw Error("Explicit exact managed proof owner scope required");
  const {files,manifest}=bundle(),{stable,bootstrap}=managedAssets();
  return exchange(target,port,{method:"managed-proof-"+method,manifest,stableManifest,launcher:stableLauncher,generation,...(method==="install"?{files,stable}:{})},bootstrap);
}
async function managedProofAttest(target,port,nodeId,generation){
  const {service}=require("./service.cjs"),endpoint={target,port,nodeId},pin=service("server.lookup",endpoint);
  if(!pin||!candidateHex(generation))throw Error("Independently verified existing managed proof node pin and generation required");
  const {stable,bootstrap}=managedAssets(),proof={exports:{}};
  new Function("module","exports","require",stable["provenance.cjs"])(proof,proof.exports,require);
  const approved={launcherProtocol:"uwa-stable-launcher-proof-v1",launcherDigest:stableLauncher,manifest:stableManifest,runtime:runtimeFingerprint(),generation};
  const challenge=proof.exports.createChallenge(approved,pin);
  const request={method:"managed-proof-attest",manifest:bundle().manifest,stableManifest,launcher:stableLauncher,generation,challenge:challenge.request};
  if(Buffer.byteLength(JSON.stringify(request))>4096)throw Error("Managed provenance request exceeds 4KiB");
  const reply=await exchange(target,port,request,bootstrap);
  return challenge.verify(reply,service("server.lookup",endpoint));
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
  remoteService,managedProofService,managedProofAttest,
  remoteRpc,
  runtimeManifest:()=>bundle().manifest,
  runtimeFingerprint,
  stagedCandidate,
  stagedTransfer,enrolledTransfer,enrollTransfer,
  PRIOR_218,
  executeRemote,
};

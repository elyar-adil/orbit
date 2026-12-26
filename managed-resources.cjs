// Explicit validation-only managed assets; missing/foreign bytes fail before SSH.
// This is a client resource loader, intentionally outside fixed16 runtime.
const fs=require("node:fs"),path=require("node:path"),{createHash}=require("node:crypto");
const LOCK="6019454f2515e3ddc192ea15b163b477cc98adfe3bad920ee1354d2e7781df46";
const hash=b=>createHash("sha256").update(b).digest("hex"),same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const coreNames=["launcher.py","lease.cjs"],attestNames=["provenance.cjs"],all=[...coreNames,...attestNames,"bootstrap.py"];
function inventory(dir,expected){
  const s=fs.lstatSync(dir);if(!s.isDirectory()||s.isSymbolicLink()||!same(fs.readdirSync(dir).sort(),[...expected].sort()))throw Error("Missing or unknown managed resource inventory");
}
function read(file,cap){
  const s=fs.lstatSync(file);if(!s.isFile()||s.isSymbolicLink()||s.nlink!==1||s.size>cap)throw Error("Unsafe or oversized managed resource");
  const fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0)|(fs.constants.O_NONBLOCK||0));
  try{const actual=fs.fstatSync(fd),b=Buffer.alloc(cap+1),n=fs.readSync(fd,b,0,b.length,null);
    if(!actual.isFile()||actual.nlink!==1||actual.dev!==s.dev||actual.ino!==s.ino||n!==actual.size||n>cap)throw Error("Managed resource identity/length changed");
    return b.subarray(0,n);
  }finally{fs.closeSync(fd);}
}
function group(data,locked,names,rawMax,jsonMax){
  if(locked.rawMax!==rawMax||locked.jsonMax!==jsonMax||!same(Object.keys(locked.files).sort(),[...names].sort()))throw Error("Managed package cap/inventory mismatch");
  const entries=names.map(n=>[n,data[n]]);
  if(entries.reduce((n,[,b])=>n+b.length,0)>rawMax||Buffer.byteLength(JSON.stringify(Object.fromEntries(entries.map(([n,b])=>[n,b.toString("utf8")]))))>jsonMax)throw Error("Managed package size limit");
  for(const [n,b] of entries)if(b.length!==locked.files[n].size||hash(b)!==locked.files[n].sha256)throw Error("Managed resource digest mismatch");
  if(hash(JSON.stringify(entries.map(([n,b])=>[n,hash(b)]).sort()))!==locked.digest)throw Error("Managed package aggregate mismatch");
}
function load(base){
  const root=path.join(base,"managed-launcher"),s=fs.lstatSync(root);
  if(!s.isDirectory()||s.isSymbolicLink())throw Error("Unsafe managed resource directory");
  const listed=fs.readdirSync(root).sort(),flat=same(listed,[...all,"resource-lock.json"].sort()),
    staged=same(listed,["attest-v1","core-v1","resource-lock.json"]);
  if(!flat&&!staged)throw Error("Missing or unknown managed resource inventory");
  // No fallback from a partially staged or tampered layout to source.
  const lock=read(path.join(root,"resource-lock.json"),8192);
  if(hash(lock)!==LOCK)throw Error("Independent reviewed resource lock mismatch");
  const m=JSON.parse(lock.toString("utf8"));
  if(m.format!=="uwa-managed-client-proof-resources-v1"||m.status!=="validation-only")throw Error("Unsupported managed resource lock");
  const coreDir=staged?path.join(root,"core-v1"):root,attestDir=staged?path.join(root,"attest-v1"):root;
  if(staged){inventory(coreDir,[...coreNames,"bootstrap.py"]);inventory(attestDir,attestNames);}
  const core=Object.fromEntries(coreNames.map(n=>[n,read(path.join(coreDir,n),16384)])),
    attest=Object.fromEntries(attestNames.map(n=>[n,read(path.join(attestDir,n),12288)])),boot=read(path.join(coreDir,"bootstrap.py"),131072);
  group(core,m.core,coreNames,16384,32768);group(attest,m.attestation,attestNames,12288,24576);
  if(m.transport.argvMax!==131072||m.transport.file!=="bootstrap.py"||boot.length>=131072||boot.length!==m.transport.size||hash(boot)!==m.transport.sha256)throw Error("Managed client bootstrap digest mismatch");
  const stable={...core,...attest},manifest=Object.fromEntries(Object.entries(stable).map(([n,b])=>[n,hash(b)]));
  if(hash(JSON.stringify(Object.entries(manifest).sort()))!==m.combinedProofOnlyDigest)throw Error("Managed combined proof identity mismatch");
  return {stable:Object.fromEntries(Object.entries(stable).map(([n,b])=>[n,b.toString("utf8")])),manifest,launcher:m.combinedProofOnlyDigest,bootstrap:boot.toString("utf8")};
}
module.exports={load};

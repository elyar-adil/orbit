// Isolated Linux design proof; not production Uwa source.
const fs=require("node:fs"),path=require("node:path");
const fail=m=>{throw Error(m)};
const hex64=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
function linuxDev(dev){
  // Linux dev_t major/minor encoding, not an inode-name string comparison.
  const major=((dev&0xfff00n)>>8n)|((dev>>32n)&~0xfffn);
  const minor=(dev&0xffn)|((dev>>12n)&~0xffn);
  return [major,minor];
}
function parseFdinfo(text,held){
  if(typeof text!=="string"||Buffer.byteLength(text)>4096)fail("Malformed fdinfo");
  const lines=text.split("\n"),ino=lines.filter(line=>line.startsWith("ino:")),locks=lines.filter(line=>line.startsWith("lock:"));
  const m=ino.length===1&&/^ino:\s+([0-9]+)$/.exec(ino[0]);
  if(!m||BigInt(m[1])!==held.ino)fail("Kernel fdinfo inode mismatch");
  // PID is diagnostic only (kernel reports 0 after original holder exits).
  // Exactly one whole-file shared open-file-description flock is required.
  const l=locks.length===1&&/^lock:\s+[1-9][0-9]*:\s+FLOCK\s+ADVISORY\s+READ\s+-?[0-9]+\s+([0-9a-fA-F]+):([0-9a-fA-F]+):([0-9]+)\s+0\s+EOF$/.exec(locks[0]);
  if(!l)fail("No exact kernel-held shared flock");
  const [major,minor]=linuxDev(held.dev);
  if(BigInt("0x"+l[1])!==major||BigInt("0x"+l[2])!==minor||BigInt(l[3])!==held.ino)fail("Kernel flock device/inode mismatch");
  return true;
}
const owned=(s,mode)=>s.uid===BigInt(process.getuid())&&(s.mode&0o777n)===BigInt(mode);
function readBounded(file,limit){
  const f=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
  try{
    const b=Buffer.alloc(limit+1),n=fs.readSync(f,b,0,b.length,null);
    if(n>limit)fail("Bounded file exceeded");
    return b.subarray(0,n).toString("utf8");
  }finally{fs.closeSync(f);}
}
function verifySharedLease(fd,dir,expected){
  if(process.platform!=="linux"||!Number.isSafeInteger(fd)||fd<3||!expected||expected.protocol!=="uwa-stable-launcher-proof-v1"||
    !hex64(expected.launcher)||!hex64(expected.runtime)||!hex64(expected.generation)||
    JSON.stringify(Object.keys(expected).sort())!==JSON.stringify(["generation","launcher","protocol","runtime"]))fail("Unsupported lease scope");
  const d=fs.lstatSync(dir,{bigint:true});
  if(!d.isDirectory()||!owned(d,0o700))fail("Unsafe stable proof directory");
  const held=fs.fstatSync(fd,{bigint:true}),actual=fs.lstatSync(path.join(dir,"admission.lock"),{bigint:true});
  if(!held.isFile()||!actual.isFile()||!owned(held,0o600)||!owned(actual,0o600)||held.nlink!==1n||actual.nlink!==1n||held.size!==0n||
    held.dev!==actual.dev||held.ino!==actual.ino)fail("Stable admission inode mismatch");
  const marker=path.join(dir,"generation.json"),s=fs.lstatSync(marker,{bigint:true});
  if(!s.isFile()||!owned(s,0o600)||s.nlink!==1n||s.size>4096n||readBounded(marker,4096)!==JSON.stringify(expected))fail("Stable generation identity mismatch");
  // Procfs unavailable/inaccessible or parse unsupported -> rejection.
  parseFdinfo(readBounded("/proc/self/fdinfo/"+fd,4096),held);
  const again=fs.fstatSync(fd,{bigint:true}),atPath=fs.lstatSync(path.join(dir,"admission.lock"),{bigint:true});
  if(again.dev!==held.dev||again.ino!==held.ino||atPath.dev!==held.dev||atPath.ino!==held.ino||atPath.nlink!==1n)fail("Stable lease identity changed");
  return true;
}
module.exports={verifySharedLease,parseFdinfo,linuxDev,readBounded};

// Verify actual platform-staged resources, no external SSH. Mock transport
// before require, fail if invalid/absent resources ever reach execFile.
const a=require("node:assert/strict"),fs=require("node:fs"),os=require("node:os"),path=require("node:path"),c=require("node:crypto"),cp=require("node:child_process");
const [folderArg,mode]=process.argv.slice(2),folder=path.resolve(folderArg),hash=b=>c.createHash("sha256").update(b).digest("hex");
async function main(){
 a(["off","on"].includes(mode));
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-staged-resource-smoke-"));let transports=0;
 const original=cp.execFile;cp.execFile=()=>{transports++;throw Error("Unexpected remote transport");};
 try{
  const names=["backend.cjs","bots.cjs","cli.cjs","daemon.cjs","daemon-client.cjs","delegations.cjs","local.cjs","service.cjs","memory.cjs","peers.cjs","server-identity.cjs","remote-channel.cjs","worker.py","remote-daemon.cjs","remote-bootstrap.py","nodes.cjs"];
  for(const n of names)fs.copyFileSync(path.join(folder,n),path.join(temp,n));
  const actual=require(path.join(temp,"remote-daemon.cjs"));
  const deny=async re=>{await a.rejects(actual.managedProofService("install","fixture",null,"a".repeat(64)),re);a.equal(transports,0);};
  const dir=path.join(folder,"managed-launcher"),loader=path.join(folder,"managed-resources.cjs");
  if(mode==="off"){a(!fs.existsSync(dir)&&!fs.existsSync(loader));await deny(/unavailable/);console.log("PASS actual platform default stage excludes proof resources, no SSH");return;}
  a.equal(hash(fs.readFileSync(loader)),"1906413757330cdc17573bcb8ba70ee17b4c34313a26c0912235b0a963f0d979");
  a.equal(hash(fs.readFileSync(path.join(dir,"resource-lock.json"))),"6019454f2515e3ddc192ea15b163b477cc98adfe3bad920ee1354d2e7781df46");
  const assets=require(loader).load(folder);a.equal(assets.launcher,"797355c5c0c7a5e5ffc72a69573266717a1cd3a28e06a3e1910b6dbbc5e000d9");a.equal(Object.values(assets.stable).reduce((n,v)=>n+Buffer.byteLength(v),0),16125);
  fs.copyFileSync(loader,path.join(temp,"managed-resources.cjs"));
  fs.cpSync(dir,path.join(temp,"managed-launcher"),{recursive:true});
  for(const rel of ["managed-resources.cjs","managed-launcher/resource-lock.json","managed-launcher/core-v1/bootstrap.py","managed-launcher/core-v1/launcher.py","managed-launcher/core-v1/lease.cjs","managed-launcher/attest-v1/provenance.cjs"]){
    const f=path.join(temp,rel),b=fs.readFileSync(f);fs.appendFileSync(f,"\n// tamper");await deny(/digest|mismatch|size/i);fs.writeFileSync(f,b);fs.unlinkSync(f);await deny(/unavailable|ENOENT|unknown|missing/i);fs.writeFileSync(f,b);
  }
  console.log("PASS actual platform opt-in separately pinned staged core+attest+bootstrap exact bytes; all missing/tamper fail before SSH");
 }finally{cp.execFile=original;fs.rmSync(temp,{recursive:true,force:true});}
}
main().catch(e=>{console.error(e);process.exitCode=1;});

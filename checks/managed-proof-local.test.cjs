const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),os=require("node:os"),path=require("node:path"),net=require("node:net"),crypto=require("node:crypto"),{execFileSync,spawnSync}=require("node:child_process");
test("Fresh explicit Linux managed proof, actual guarded installed CLI and detached daemon lifetime; legacy unchanged",{skip:process.platform!=="linux",timeout:90000},async t=>{
  const real=process.env.UWA_MANAGED_PROOF_REAL_SSH;
  const root=real||fs.mkdtempSync(path.join(os.tmpdir(),"uwa-managed-proof-")),homes={proof:path.join(root,"proof"),legacy:path.join(root,"legacy")};
  if(!real){
    for(const h of Object.values(homes))fs.mkdirSync(h,{mode:0o700});
    fs.writeFileSync(path.join(root,"ssh"),'#!/bin/sh\nwhile [ "$#" -gt 2 ]; do shift; done\ncase "$1" in proof) export HOME="$UWA_MANAGED_TEST/proof";; legacy) export HOME="$UWA_MANAGED_TEST/legacy";; *) exit 2;; esac\nexec sh -c "$2"\n',{mode:0o700});
  }
  const env={...process.env,...(real?{}:{PATH:root+":"+process.env.PATH,UWA_MANAGED_TEST:root}),UWA_STATE_DIR:path.join(root,"client")};
  const src=path.resolve(__dirname,".."),cliPath=path.join(src,"cli.cjs"),generation=crypto.randomBytes(32).toString("hex");
  const cli=(...args)=>JSON.parse(execFileSync(process.execPath,[cliPath,...args],{env,encoding:"utf8",timeout:25000}));
  const managed=(verb,g=generation)=>cli("service","managed-proof-"+verb,"--ssh","proof","--generation",g);
  const deny=(fn,re)=>assert.throws(fn,e=>re.test(String(e.stdout||""))||re.test(e.message));
  const home=homes.proof,base=path.join(home,".uwa"),runtimeDir=path.join(base,"remote-runtime"),state=path.join(base,"service"),guard=path.join(base,"stable-admission-v1");
  const localEnv={...env,HOME:home,UWA_STATE_DIR:state};delete localEnv.UWA_MANAGED_PROOF_FD;delete localEnv.UWA_MANAGED_PROOF_GENERATION;
  const local=(file,args,extra={})=>spawnSync(process.execPath,[file,...args],{env:{...localEnv,...extra},encoding:"utf8",timeout:15000});
  t.after(()=>{try{managed("stop");}catch{}try{cli("service","stop","--ssh","legacy");}catch{}if(!real)fs.rmSync(root,{recursive:true,force:true});});
  // Status on nonexistent proof installation must not create the private root.
  deny(()=>managed("status"),/No such file|not found/);assert(!fs.existsSync(base));
  const r=require("../remote-daemon.cjs"),manifest=r.runtimeManifest(),files=Object.fromEntries(Object.keys(manifest).map(n=>[n,fs.readFileSync(path.join(src,n),"utf8")]));
  const rawSize=Object.values(files).reduce((n,v)=>n+Buffer.byteLength(v),0);
  const stable=Object.fromEntries(["launcher.py","lease.cjs","provenance.cjs"].map(n=>[n,fs.readFileSync(path.join(src,"managed-launcher",n),"utf8")])),stableManifest=Object.fromEntries(Object.entries(stable).map(([n,v])=>[n,crypto.createHash("sha256").update(v).digest("hex")]));
  const launcher=crypto.createHash("sha256").update(JSON.stringify(Object.entries(stableManifest).sort())).digest("hex"),encoded=Buffer.byteLength(JSON.stringify({method:"managed-proof-install",manifest,files,generation,stable,stableManifest,launcher}));
  assert(Object.values(stable).reduce((n,v)=>n+Buffer.byteLength(v),0)<16384&&Buffer.byteLength(JSON.stringify(stable))<32768);
  assert.equal(Object.keys(files).length,16);assert(rawSize<400*1024&&encoded<2*1024*1024);
  assert.equal(require("../server-identity.cjs").MAX_CLEAR,400*1024);
  console.log("Managed proof raw",rawSize,"bootstrap JSON",encoded,"bootstrap argv",fs.statSync(path.join(src,"managed-launcher","bootstrap.py")).size);
  const i=managed("install");
  assert(i.installed&&i.managedProof&&i.active===0&&i.generation===generation&&i.launcher===launcher);
  assert.equal(managed("status").pid,i.pid);assert.equal(managed("key").runtime,i.runtime);
  const descriptor=JSON.parse(fs.readFileSync(path.join(state,"daemon.json"),"utf8")),marker=fs.readFileSync(path.join(guard,"generation.json"));
  assert.equal(descriptor.pid,i.pid);
  const exclusive=()=>{try{execFileSync("python3",["-c","import sys,fcntl; f=open(sys.argv[1],'rb');fcntl.flock(f,fcntl.LOCK_EX|fcntl.LOCK_NB)",path.join(guard,"admission.lock")],{stdio:"ignore"});return true;}catch{return false;}};
  assert(!exclusive(),"resident actual detached daemon holds inherited lease after SSH launcher exits");
  deny(()=>managed("install"),/requires absent private Uwa root/);
  deny(()=>managed("status","f".repeat(64)),/generation\/runtime mismatch/);
  deny(()=>cli("service","status","--ssh","proof"),/rejects ordinary\/legacy/);
  deny(()=>cli("service","start","--ssh","proof"),/rejects ordinary\/legacy/);
  const unwrapped=local(path.join(runtimeDir,"cli.cjs"),["service","status"]);assert.notEqual(unwrapped.status,0);assert.match(unwrapped.stdout,/unwrapped entry denied/);
  if(real){
    const remote=spawnSync("ssh",["-F",env.UWA_SSH_CONFIG,"-T","-oBatchMode=yes","-oStrictHostKeyChecking=yes","proof","node "+JSON.stringify(path.join(runtimeDir,"cli.cjs"))+" service status"],{env,encoding:"utf8",timeout:15000});
    assert.notEqual(remote.status,0);assert.match(remote.stdout,/unwrapped entry denied/);
  }
  const direct=local("-e",[`require(${JSON.stringify(path.join(runtimeDir,"service.cjs"))}).service("bot.list")`]);assert.notEqual(direct.status,0);assert.match(direct.stderr,/unwrapped entry denied/);
  const directProvider=local("-e",[`require(${JSON.stringify(path.join(runtimeDir,"bots.cjs"))}).runBot({},()=>{})`]);assert.notEqual(directProvider.status,0);assert.match(directProvider.stderr,/unwrapped entry denied/);
  const directPty=local("-e",[`require(${JSON.stringify(path.join(runtimeDir,"backend.cjs"))}).launch({},()=>{})`]);assert.notEqual(directPty.status,0);assert.match(directPty.stderr,/unwrapped entry denied/);
  const forged=local(path.join(runtimeDir,"cli.cjs"),["service","status"],{UWA_MANAGED_PROOF_GENERATION:generation,UWA_MANAGED_PROOF_FD:"3"});
  assert.notEqual(forged.status,0);
  const unlockedFd=fs.openSync(path.join(guard,"admission.lock"),"r");
  try{
    const unlocked=spawnSync(process.execPath,[path.join(runtimeDir,"cli.cjs"),"service","status"],{env:{...localEnv,UWA_MANAGED_PROOF_GENERATION:generation,UWA_MANAGED_PROOF_FD:"3",UWA_EXPECTED_RUNTIME:i.runtime},stdio:["ignore","pipe","pipe",unlockedFd],encoding:"utf8"});
    assert.notEqual(unlocked.status,0);assert.match(unlocked.stdout,/No exact kernel-held shared flock/);
  }finally{fs.closeSync(unlockedFd);}
  const guardFile=path.join(base,"stable-launcher-v1","lease.cjs"),guardBytes=fs.readFileSync(guardFile);
  fs.appendFileSync(guardFile,"// tamper");
  try{deny(()=>managed("status"),/Stable launcher hash mismatch/);}finally{fs.writeFileSync(guardFile,guardBytes);}

  // Existing loopback daemon token alone cannot admit application work in
  // the proof-only generation; no actual provider command is launched.
  const raw=method=>new Promise((resolve,reject)=>{
    const s=net.connect(descriptor.port,"127.0.0.1",()=>s.write(JSON.stringify({token:descriptor.token,method,data:{}})+"\n"));let text="";
    s.setEncoding("utf8");s.on("data",x=>text+=x);s.on("end",()=>resolve(JSON.parse(text)));s.on("error",reject);
  });
  for(const method of ["start","worker.start","queue.resume","peer.delivery"])assert.match((await raw(method)).error,/application admission unavailable/);
  assert.equal(managed("status").active,0);
  assert(fs.readFileSync(path.join(guard,"generation.json")).equals(marker));
  managed("stop");
  const deadline=Date.now()+5000;while(!exclusive()&&Date.now()<deadline)await new Promise(r=>setTimeout(r,30));
  assert(exclusive(),"guarded stop releases exact resident lifetime lock, no activation");
  const legacy=cli("service","start","--ssh","legacy");assert.equal(cli("service","status","--ssh","legacy").pid,legacy.pid);
  deny(()=>cli("service","managed-proof-install","--ssh","legacy","--generation",generation),/requires absent private Uwa root/);
  assert.equal(cli("service","status","--ssh","legacy").pid,legacy.pid);
  assert(!fs.existsSync(path.join(homes.legacy,".uwa","stable-admission-v1")));
  console.log("PASS actual installed proof daemon via "+(real?"real OpenSSH":"local streaming shim")+" inherited stable lease; direct/legacy/stale/work admission rejected; unmanaged legacy untouched");
});

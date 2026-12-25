// Disposable local SSH-command shim only; no work/provider/transfer endpoint.
const t=require("node:test"),a=require("node:assert/strict"),fs=require("node:fs"),os=require("node:os"),path=require("node:path"),c=require("node:crypto"),{spawnSync,execFileSync}=require("node:child_process"),{DatabaseSync}=require("node:sqlite");
t("Distinct actual split SSH proof challenge, independent pin, durable nonce replay and quota", {skip:process.platform!=="linux",timeout:90000},()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-attest-shim-")),real=process.env.UWA_MANAGED_ATTEST_REAL_SSH,home=path.join(real||root,real?"attest":"home"),client=path.join(root,"client"),target=real?"attest":"fixture";
 if(!real)fs.mkdirSync(home,{mode:0o700});
 const record=path.join(root,"calls");
 fs.writeFileSync(path.join(root,"ssh"),`#!/usr/bin/env node
const fs=require("fs"),{spawnSync}=require("child_process");const argv=process.argv.slice(2),input=fs.readFileSync(0);const q=JSON.parse(input);
fs.appendFileSync(process.env.UWA_TEST_RECORD,q.method+"\\n");
const actual=process.env.UWA_MANAGED_ATTEST_REAL_SSH_BIN;const r=spawnSync(actual||"sh",actual?argv:["-c",argv.at(-1)],{env:{...process.env,HOME:process.env.UWA_FIXTURE_HOME},input,encoding:"utf8"});
if(process.env.UWA_ATTEST_TAMPER&&q.method==="managed-proof-attest"){const data=JSON.parse(r.stdout);if(data.value?.proof)data.value.signature=(data.value.signature[0]==="0"?"1":"0")+data.value.signature.slice(1);process.stdout.write(JSON.stringify(data));}
else process.stdout.write(r.stdout||"");process.stderr.write(r.stderr||"");process.exit(r.status??1);
`,{mode:0o700});
 const src=path.resolve(__dirname,".."),cliPath=path.join(src,"cli.cjs"),remote=require("../remote-daemon.cjs"),prov=require("../managed-launcher/provenance.cjs"),manifest=remote.runtimeManifest(),runtime=remote.runtimeFingerprint(),runtimeDir=path.join(home,".uwa","remote-runtime");
 const hash=x=>c.createHash("sha256").update(x).digest("hex"),stableManifest=Object.fromEntries(["launcher.py","lease.cjs","provenance.cjs"].map(n=>[n,hash(fs.readFileSync(path.join(src,"managed-launcher",n)))])),launcher=hash(JSON.stringify(Object.entries(stableManifest).sort())),generation=c.randomBytes(32).toString("hex");
 const approved={launcherProtocol:"uwa-stable-launcher-proof-v1",launcherDigest:launcher,manifest:stableManifest,runtime,generation};
 const env={...process.env,PATH:root+":"+process.env.PATH,UWA_FIXTURE_HOME:home,UWA_TEST_RECORD:record,UWA_STATE_DIR:client};
 const call=(verb,extra=[],e={})=>spawnSync(process.execPath,[cliPath,"service","managed-proof-"+verb,"--ssh",target,"--generation",generation,...extra],{env:{...env,...e},encoding:"utf8",timeout:25000});
 const ok=r=>{a.equal(r.status,0,r.stdout+r.stderr);return JSON.parse(r.stdout);};
 const deny=(r,re)=>{a.notEqual(r.status,0);a.match(r.stdout||r.stderr,re);};
 const install=ok(call("install")),discovery=ok(call("key"));a(install.installed&&install.launcher===launcher&&install.runtime===runtime);
 let stopped=false;
 try{
   const ownerDb=path.join(home,".uwa","service","state.sqlite");
   // Independent trusted fixture owner-local PUBLIC key, not TOFU.
   const db=new DatabaseSync(ownerDb,{readOnly:true});let owner;try{owner=db.prepare("SELECT nodeId,publicKey FROM server_identity WHERE id=1").get();}finally{db.close();}
   const fp=hash(c.createPublicKey(owner.publicKey).export({type:"spki",format:"der"}));
   a.deepEqual([discovery.nodeId,discovery.publicKey,discovery.fingerprint],[owner.nodeId,owner.publicKey,fp]);
   const count=()=>fs.readFileSync(record,"utf8").trim().split("\n").length;
   const before=count();deny(call("attest",["--node",owner.nodeId]),/Independently verified existing/);a.equal(count(),before,"no TOFU or network when independent pin absent");
   const old=process.env.UWA_STATE_DIR;process.env.UWA_STATE_DIR=client;
   const service=require("../service.cjs").service;let pin;
   try{pin=service("server.pin",{target,nodeId:owner.nodeId,publicKey:owner.publicKey,fingerprint:fp});}finally{if(old===undefined)delete process.env.UWA_STATE_DIR;else process.env.UWA_STATE_DIR=old;}
   const beforeDb=hash(fs.readFileSync(ownerDb));
   const good=ok(call("attest",["--node",owner.nodeId]));
   a.deepEqual(good,{verified:true,nodeId:pin.nodeId,launcher,runtime,generation,capabilities:["managed.proof.status"],workAdmission:false,activationSupported:false});
   a.equal(hash(fs.readFileSync(ownerDb)),beforeDb,"attest does not mutate owner service DB");
   deny(call("attest",["--node",owner.nodeId],{UWA_ATTEST_TAMPER:"1"}),/signature mismatch/);
   deny(call("attest",["--node",c.randomUUID()]),/pinned to another server node/);
   const raw=req=>{
     const [bin,argv]=require("../backend.cjs").command({target,root:"."},true,["python3","-c",fs.readFileSync(path.join(src,"managed-launcher","bootstrap.py"),"utf8")],true);
     argv[argv.indexOf("-tt")]="-T";
     const payload={method:"managed-proof-attest",manifest,stableManifest,launcher,generation,challenge:req};
     // Disposable real listener or local streaming shim; no external host.
     const r=spawnSync(bin,argv,{env,input:JSON.stringify(payload),encoding:"utf8",timeout:25000});
     a.equal(r.status,0,r.stderr);return JSON.parse(r.stdout);
   };
   const newChallenge=()=>prov.createChallenge(approved,pin);
   const q=newChallenge(),reply=raw(q.request);a(reply.value?.proof);a(q.verify(reply.value,pin).verified);
   const signedBytes=Buffer.byteLength(JSON.stringify(reply));a(signedBytes<4096&&!JSON.stringify(reply).includes("PRIVATE KEY"));console.log("Actual bounded signed response bytes",signedBytes);
   const unlocked=fs.openSync(path.join(home,".uwa","stable-admission-v1","admission.lock"),"r");
   try{
     const script="const p=require(process.argv[1]);p.ownerSign(process.argv[2],JSON.parse(process.argv[3]),JSON.parse(process.argv[4]),process.argv[5]).then(()=>process.exit(0)).catch(e=>{console.log(e.message);process.exit(1)})";
     const r=spawnSync(process.execPath,["-e",script,path.join(home,".uwa","stable-launcher-v1","provenance.cjs"),runtimeDir,JSON.stringify(newChallenge().request),JSON.stringify(stableManifest),launcher],
     {env:{...env,HOME:home,UWA_STATE_DIR:path.join(home,".uwa","service"),UWA_EXPECTED_RUNTIME:runtime,UWA_MANAGED_PROOF_GENERATION:generation,UWA_MANAGED_PROOF_FD:"3"},stdio:["ignore","pipe","pipe",unlocked],encoding:"utf8"});
     a.notEqual(r.status,0);a.match(r.stdout,/kernel-held shared flock/);
   }finally{fs.closeSync(unlocked);}

   a.match(raw(q.request).error,/nonce replay/); // new signer invocation, durable receipt
   // Durable nonce remains after actual guarded daemon stop/start. This is a
   // local-only explicit fixture restart, not an exposed product operation.
   const oldPid=install.pid;stopped=ok(call("stop")).stopped;a(stopped);
   a.match(raw(newChallenge().request).error,/daemon|ENOENT|connect/i);
   const python='import os,sys,fcntl,subprocess;h,r,g,d=sys.argv[1:];fd=os.open(h+"/.uwa/stable-admission-v1/admission.lock",os.O_RDONLY);fcntl.flock(fd,fcntl.LOCK_SH);env={**os.environ,"HOME":h,"UWA_EXPECTED_RUNTIME":d,"UWA_MANAGED_PROOF_GENERATION":g,"UWA_MANAGED_PROOF_FD":str(fd)};env.pop("UWA_STATE_DIR",None);subprocess.run(["node",r+"/cli.cjs","service","start"],env=env,pass_fds=(fd,),check=True)';
   const restarted=JSON.parse(execFileSync("python3",["-c",python,home,runtimeDir,generation,runtime],{env,encoding:"utf8",timeout:25000}));
   stopped=false;a.notEqual(restarted.pid,oldPid);a.match(raw(q.request).error,/nonce replay/);
   const req2=newChallenge().request;
   for(const changed of [{scope:"maintenance-transfer-v2"},{launcher:"f".repeat(64)},{runtime:"f".repeat(64)},{generation:"f".repeat(64)},{nodeId:c.randomUUID()},{serverFingerprint:"f".repeat(64)},{expires:Date.now()-1},{extra:true}])a.match(raw({...req2,...changed}).error,/challenge/);
   a.match(raw({...req2,extra:"x".repeat(5000)}).error,/Bounded managed challenge/);
   const guard=path.join(home,".uwa","stable-launcher-v1","provenance.cjs"),guardBytes=fs.readFileSync(guard);
   fs.appendFileSync(guard,"// tamper");try{a.match(raw(newChallenge().request).error,/Stable launcher hash mismatch/);}finally{fs.writeFileSync(guard,guardBytes);}
   const capReceipt=newChallenge();a(capReceipt.verify(raw(capReceipt.request).value,pin).verified);
   // Capacity: deterministic owner-local fixture prefill; live verifier
   // neither deletes nonexpired receipts nor signs while capacity is full.
   const ledger=path.join(home,".uwa","stable-attest-v1","nonces.sqlite"),rdb=new DatabaseSync(ledger);
   try{rdb.exec("BEGIN IMMEDIATE");try{const existing=rdb.prepare("SELECT COUNT(*) n FROM used").get().n,put=rdb.prepare("INSERT INTO used VALUES (?,?)"),exp=Date.now()+15000;
       a(existing>0&&existing<255);for(let i=0;i<255-existing;i++)put.run(hash("fixture-"+i),exp);rdb.exec("COMMIT");}catch(e){rdb.exec("ROLLBACK");throw e;}
     const last=newChallenge();a(last.verify(raw(last.request).value,pin).verified);
     a.equal(rdb.prepare("SELECT COUNT(*) n FROM used").get().n,256);
     a.match(raw(newChallenge().request).error,/nonce quota/);
     a.equal(rdb.prepare("SELECT COUNT(*) n FROM used").get().n,256);
     a(rdb.prepare("SELECT 1 FROM used WHERE nonce=?").get(hash("fixture-0")));a(rdb.prepare("SELECT 1 FROM used WHERE nonce=?").get(capReceipt.request.clientNonce));
     rdb.prepare("UPDATE used SET expires=?").run(Date.now()-1); // expiry fixture only
     const expired=newChallenge();a(expired.verify(raw(expired.request).value,pin).verified);a.equal(rdb.prepare("SELECT COUNT(*) n FROM used").get().n,1);
     rdb.prepare("UPDATE clock SET t=?").run(Date.now()+60000);
     a.match(raw(newChallenge().request).error,/clock rollback/);
     a.equal(rdb.prepare("SELECT COUNT(*) n FROM used").get().n,1);
   }finally{rdb.close();}
   a.equal(ok(call("status")).active,0);
   console.log("PASS actual distinct "+(real?"real OpenSSH":"local SSH shim")+" signed proof, independent pin/no TOFU, signature tamper, exact scope/gen/key, durable nonce replay through signer+daemon restart, full quota rejects and expiry/clock rollback, no work or activation");
 }finally{if(!stopped)try{call("stop");}catch{}fs.rmSync(root,{recursive:true,force:true});}
});

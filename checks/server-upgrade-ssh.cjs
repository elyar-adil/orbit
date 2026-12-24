const fs=require("node:fs"),path=require("node:path"),assert=require("node:assert/strict"),{execFileSync}=require("node:child_process"),{DatabaseSync}=require("node:sqlite");
const backend=require("../backend.cjs"),channel=require("../remote-channel.cjs");
const f=JSON.parse(fs.readFileSync(process.argv[2])),home=path.join(f.dir,"home"),base=path.join(home,".uwa");
const q={target:"uwa-ci",root:f.root,binding:f.binding};
const call=(op,extra={})=>backend.request({...q,op,...extra});
const old=(...args)=>JSON.parse(execFileSync(process.execPath,[path.join(f.dir,"old","cli.cjs"),...args],{encoding:"utf8",timeout:30000}));
const oldView=()=>old("session","view",f.primaryId,"--bot",f.botId,"--binding-json",JSON.stringify(f.binding),"--ssh","uwa-ci","--node",f.binding.nodeId).result;
const oldStatus=()=>old("service","status","--ssh","uwa-ci");
const upgrade=()=>call("remoteServerUpgrade",{authorized:true});
const queue=(key)=>old("session","enqueue",f.primaryId,"--bot",f.botId,"--body","UPGRADE_HOLD","--key",key,"--binding-json",JSON.stringify(f.binding),"--ssh","uwa-ci","--node",f.binding.nodeId).result;
function snapshot(){
  const file=path.join(base,"service","state.sqlite"),meta=fs.statSync(file);
  const db=new DatabaseSync(file,{readOnly:true});
  try{return JSON.parse(JSON.stringify({identity:[meta.dev,meta.ino,meta.mode&0o777],rows:Object.fromEntries(["service_meta","profiles","primary_sessions","tasks","primary_inputs","primary_queue","task_events"].map(t=>[t,db.prepare("SELECT * FROM "+t+" ORDER BY rowid").all()]))}));}
  finally{db.close();}
}
async function wait(fn,ms=25000){const end=Date.now()+ms;while(Date.now()<end){const r=await fn();if(r)return r;await new Promise(r=>setTimeout(r,200));}throw Error("Timed out waiting for old daemon");}
async function finish(verifyOnly=false){
  if(!verifyOnly){const result=await upgrade();assert.equal(result.state,"upgraded");assert.equal(result.nodeId,f.binding.nodeId);}
  assert.equal(fs.existsSync(path.join(base,"remote-upgrade.json")),false);
  assert(fs.existsSync(path.join(base,"remote-runtime.previous","remote-bootstrap.py")));
  for(const folder of ["remote-runtime","remote-runtime.previous"]){
    assert.equal(fs.statSync(path.join(base,folder)).mode&0o777,0o700);
    assert(fs.readdirSync(path.join(base,folder)).every(name=>(fs.statSync(path.join(base,folder,name)).mode&0o777)===0o600));
  }
  assert.deepEqual(snapshot(),JSON.parse(fs.readFileSync(path.join(f.dir,"snapshot.json"))));
  const key=JSON.parse(execFileSync(process.execPath,[path.join(__dirname,"../cli.cjs"),"server","key"],{
    encoding:"utf8",env:{...process.env,HOME:home,UWA_STATE_DIR:path.join(base,"service")}
  }));
  const ready=await call("remoteServerTrust",{fingerprint:key.fingerprint});
  assert.equal(ready.state,"ready");assert.equal(ready.pin.nodeId,f.binding.nodeId);
  const view=await call("remotePrimaryView",{primaryId:f.primaryId,botId:f.botId});
  assert.equal(view.id,f.primaryId);assert.equal(view.turns.filter(t=>t.result==="UPGRADE_REPLY").length,3);
  const retry=await call("remotePrimaryEnqueue",{primaryId:f.primaryId,botId:f.botId,body:"UPGRADE_HOLD",requestKey:"old-one"});
  assert.equal(retry.id,JSON.parse(fs.readFileSync(path.join(f.dir,"first-queue.json"))).id);
  assert.equal(fs.readFileSync(path.join(f.root,"server-order"),"utf8"),"start\ndone\nstart\ndone\nstart\ndone\n");
  console.log("PASS prior exact primary identity, tasks/events/durable keys and verified persistent Server after maintenance recovery");
}
(async()=>{
  if(["finish","verify"].includes(process.argv[3])){await finish(process.argv[3]==="verify");return;}
  const status=await call("remoteServerStatus");assert.equal(status.state,"upgrade");assert.equal(status.version.from,"2.0.17");
  const original=oldStatus(),foreign=old("service","status","--ssh","uwa-ci-2");
  await assert.rejects(call("remoteServerUpgrade",{authorized:false}),/explicit offline maintenance/i);
  await assert.rejects(backend.request({...q,target:"uwa-ci-2",op:"remoteServerUpgrade",authorized:true}),/observed SSH node/);
  assert.equal(oldStatus().pid,original.pid);
  assert.equal(old("service","status","--ssh","uwa-ci-2").pid,foreign.pid);
  assert(!fs.existsSync(path.join(f.dir,"home2/.uwa/remote-upgrade.json")));
  const file=path.join(base,"remote-runtime","worker.py"),bytes=fs.readFileSync(file);
  try{
    fs.appendFileSync(file,"\n");
    assert.equal((await call("remoteServerStatus")).state,"incompatible");
    await assert.rejects(upgrade(),/exact published 2.0.17/);
  }finally{fs.writeFileSync(file,bytes);}
  assert.equal(oldStatus().pid,original.pid);
  const first=queue("old-one");
  fs.writeFileSync(path.join(f.dir,"first-queue.json"),JSON.stringify(first));
  await wait(()=>fs.existsSync(path.join(f.root,"server-order")));
  const second=queue("old-two");
  await assert.rejects(upgrade(),/Maintenance refused: active, pending or unconfirmed/);
  assert.equal(oldStatus().pid,original.pid);
  assert.equal(fs.existsSync(path.join(base,"remote-upgrade.json")),false);
  fs.writeFileSync(path.join(f.root,"release-server"),"go");
  await wait(()=>oldView().turns.filter(t=>t.result==="UPGRADE_REPLY").length===2);
  assert.equal(oldStatus().active,0);
  // A parked queue with no running daemon is also unsafe to upgrade.
  assert(old("service","stop","--ssh","uwa-ci").stopped);
  await wait(()=>!fs.existsSync(path.join(base,"service","daemon.json"))&&!fs.existsSync(path.join(base,"service","daemon.lock")));
  const parked=queue("old-three");assert.equal(parked.state,"pending");
  await assert.rejects(upgrade(),/unconfirmed work in primary_queue/);
  assert(!fs.existsSync(path.join(base,"service","daemon.json")));
  old("service","start","--ssh","uwa-ci");
  await wait(()=>oldView().turns.filter(t=>t.result==="UPGRADE_REPLY").length===3);
  // Simulate a previously unconfirmed durable row without running a real
  // provider; it must never be silently resolved/deleted by maintenance.
  const db=new DatabaseSync(path.join(base,"service","state.sqlite"));
  const row=db.prepare("SELECT id,state FROM tasks WHERE state='completed' LIMIT 1").get();
  db.prepare("UPDATE tasks SET state='unknown' WHERE id=?").run(row.id);
  try{await assert.rejects(upgrade(),/unconfirmed work in tasks/);}
  finally{db.prepare("UPDATE tasks SET state=? WHERE id=?").run(row.state,row.id);db.close();}
  const before=snapshot();
  fs.writeFileSync(path.join(f.dir,"snapshot.json"),JSON.stringify(before));
  // New runtime's first health command is deliberately failed by the
  // disposable SSH user's Node wrapper; old exact runtime must be restored
  // and its daemon restarted without deleting data.
  fs.writeFileSync(path.join(home,"fail-upgrade"),"1");
  await assert.rejects(upgrade(),/prior runtime restored.*fixture candidate health failure/);
  fs.unlinkSync(path.join(home,"fail-upgrade"));
  assert.equal(oldStatus().runtime,original.runtime);
  assert.equal(oldStatus().active,0);
  assert(!fs.existsSync(path.join(base,"remote-upgrade.json")));
  assert.deepEqual(snapshot(),before);
  // Kill only the new maintenance bootstrap fixture process after atomic
  // exchange and candidate daemon start but before health proof/promotion. The same authorized operation can
  // recover from private exact journal; normal RPC must fail in the meantime.
  fs.writeFileSync(path.join(home,"interrupt-upgrade"),"1");
  await assert.rejects(upgrade(),/transport failed|Invalid SSH daemon response/);
  assert(fs.existsSync(path.join(base,"remote-upgrade.json")));
  assert.equal(fs.statSync(path.join(base,"remote-upgrade.json")).mode&0o777,0o600);
  assert(fs.existsSync(path.join(base,"service","daemon.json")));
  const maintenanceGate=execFileSync(process.execPath,["-e",`require("./daemon-client.cjs").request("start",{prompt:"must not run"}).then(()=>process.exit(8)).catch(e=>console.log(e.message))`],{
    encoding:"utf8",cwd:path.resolve(__dirname,".."),env:{...process.env,UWA_STATE_DIR:path.join(base,"service")}
  });
  assert(maintenanceGate.includes("maintenance; no task admission"));
  assert.equal((await call("remoteServerStatus")).version.state,"interrupted");
  await assert.rejects(call("remotePrimaryCatalog"),/maintenance is incomplete/);
  assert.deepEqual(snapshot(),before);
  console.log("PASS real 2.0.17 maintenance authorization, wrong node/files, active and queued refusal, health-failure rollback, private interrupted journal");
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>channel.closeAll());

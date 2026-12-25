"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {createHash}=require("node:crypto"),{spawn}=require("node:child_process"),{DatabaseSync}=require("node:sqlite");
const {BASENAME,initializeIsolatedStore,openIsolatedManagedStore}=require("../opencode-managed-journal.cjs");
const digest=v=>createHash("sha256").update(v).digest("hex");
const defaultScope={sessionID:"ses_main",projectID:"project_1",root:path.resolve(os.tmpdir(),"mock-managed-root"),accountScope:"test_account_scope",providerID:"mock",modelID:"local",variant:null};
const ctx={nodeID:"node1",primaryID:"primary1",botID:"bot1",root:defaultScope.root,executionGeneration:"active_execution_1",
  scopeJSON:JSON.stringify(["http://127.0.0.1:12345","2.6.7","server_generation_1",777,defaultScope])};
function intent(key,text="synthetic",delivery="steer",c=ctx){
  const scopeJSON=c.scopeJSON;
  return {key,scopeJSON,id:"msg_"+digest("uwa-opencode:"+scopeJSON+":"+key),fingerprint:digest(JSON.stringify([scopeJSON,key,text,delivery])),text,delivery};
}
function fixture(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-managed-study-")),file=path.join(dir,BASENAME);
  t.after(()=>fs.rmSync(dir,{force:true,recursive:true}));
  initializeIsolatedStore(file);
  const reopen=()=>openIsolatedManagedStore(file),store=reopen();
  t.after(()=>store.close());
  assert.equal(store.claim(ctx).created,true);
  return {file,dir,store,reopen,j:store.forLane(ctx)};
}
const observed=(record,state,extra={})=>({state,id:record.id,fallback:false,...extra});
function child(file,context,record,startAt,crash=false){
  return new Promise((resolve,reject)=>{
    const code=`const {openIsolatedManagedStore}=require(process.argv[1]);(async()=>{const [file,context,record,start,crash]=JSON.parse(process.argv[2]);const s=openIsolatedManagedStore(file);Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,Math.max(0,start-Date.now()));try{const r=await s.forLane(context).reserve(record);require("node:fs").writeSync(1,JSON.stringify({created:r.created,id:r.record.id})+"\\n");if(crash)process.kill(process.pid,"SIGKILL");}finally{s.close();}})().catch(e=>{console.error(e.message);process.exitCode=1;})`;
    const proc=spawn(process.execPath,["--no-warnings","-e",code,require.resolve("../opencode-managed-journal.cjs"),JSON.stringify([file,context,record,startAt,crash])],{stdio:["ignore","pipe","pipe"]});
    let stdout="",stderr="";proc.stdout.on("data",b=>stdout+=b);proc.stderr.on("data",b=>stderr+=b);
    proc.on("error",reject);proc.on("close",(status,signal)=>status===0||crash&&signal==="SIGKILL"?resolve(JSON.parse(stdout.trim())):reject(Error(stderr||String(signal))));
  });
}
test("actual independent SQLite processes race exactly one durable permit",async t=>{
  const f=fixture(t),r=intent("race"),start=Date.now()+350;
  const a=child(f.file,ctx,r,start),b=child(f.file,ctx,r,start);
  const answers=await Promise.all([a,b]);assert.equal(answers.filter(x=>x.created).length,1);
  assert.ok(answers.every(x=>x.id===r.id));
  assert.equal(f.j.status(r.key).state,"reserved");assert.deepEqual(f.j.history(r.key).map(x=>x.state),["reserved"]);
  assert.equal((await f.j.reserve(r)).created,false);
});
test("crash after permit (independent process SIGKILL before close), restart absence never creates a new permit",async t=>{
  const f=fixture(t),r=intent("lost");
  assert.equal((await child(f.file,ctx,r,Date.now(),true)).created,true);
  const reopened=f.reopen();try{
    const j=reopened.forLane(ctx);assert.deepEqual(await j.get(r.key),r);
    assert.equal((await j.reserve(r)).created,false);
    j.observe(r,{state:"unknown",fallback:false});assert.equal(j.status(r.key).state,"unknown");
    await assert.rejects(j.reserve(intent("fresh")),/unresolved/);
    assert.equal((await j.reserve(r)).created,false);
    j.observe(r,observed(r,"admitted"));assert.equal(j.status(r.key).state,"admitted");
    assert.equal((await j.reserve(intent("fresh"))).created,true);
  }finally{reopened.close();}
});
test("stale owner generation, changed scope, duplicate provider session and alternate primary fail closed",async t=>{
  const f=fixture(t),r=intent("scope");
  assert.equal(f.store.claim(ctx).created,false);
  const stale={...ctx,executionGeneration:"active_execution_2"};
  assert.throws(()=>f.store.claim(stale),/generation/);
  await assert.rejects(f.store.forLane(stale).reserve(r),/generation/);
  assert.throws(()=>f.store.claim({...ctx,primaryID:"other"}),/generation/);
  assert.throws(()=>f.store.claim({...ctx,nodeID:"node2",primaryID:"p2",botID:"bot2"}),/UNIQUE/);
  await assert.rejects(f.j.reserve({...r,scopeJSON:ctx.scopeJSON.replace("project_1","project_2")}),/scope/);
  await assert.rejects(f.j.reserve({...r,fingerprint:"wrong"}),/fingerprint/);
  assert.equal(await f.j.get(r.key),undefined);
});
test("exact request key and immutable body/delivery survive lost ACK, no fallback or deletion",async t=>{
  const f=fixture(t),r=intent("immutable");
  assert.equal((await f.j.reserve(r)).created,true);
  for(const change of [intent(r.key,"different"),intent(r.key,r.text,"queue")])await assert.rejects(f.j.reserve(change),/conflict/);
  f.j.observe(r,observed(r,"admitted"));
  f.j.observe(r,observed(r,"delivered"));
  assert.equal(f.j.status(r.key).executionTerminal,false);
  assert.equal(f.j.status(r.key).fallback,false);
  const db=new DatabaseSync(f.file);try{
    assert.throws(()=>db.prepare("UPDATE managed_requests SET text=? WHERE key=?").run("changed",r.key),/immutable/);
    assert.throws(()=>db.prepare("DELETE FROM managed_requests WHERE key=?").run(r.key),/immutable/);
    assert.throws(()=>db.exec("DELETE FROM managed_observations"),/append-only/);
    assert.throws(()=>db.exec("UPDATE managed_lanes SET executionGeneration='new'"),/release not implemented/);
  }finally{db.close();}
  assert.deepEqual((await f.j.get(r.key)),r);
});
test("uncertain observation blocks fresh admission even after delivery; stronger historical evidence cannot regress",async t=>{
  const {j}=fixture(t),r=intent("late-unknown");
  await j.reserve(r);j.observe(r,observed(r,"admitted"));j.observe(r,observed(r,"delivered"));
  j.observe(r,{state:"unknown",fallback:false});await assert.rejects(j.reserve(intent("next")),/unresolved/);
  assert.throws(()=>j.observe(r,observed(r,"admitted")),/regressive/);
  assert.throws(()=>j.observe(r,observed(r,"terminal",{outcome:"cancelled"})),/regressive/);
  j.observe(r,observed(r,"delivered"));assert.equal((await j.reserve(intent("next"))).created,true);
});
test("per-inbox cancellation is not execution terminal; provider session-wide terminal evidence rejected",async t=>{
  const f=fixture(t),r=intent("cancel");
  await f.j.reserve(r);
  assert.throws(()=>f.j.observe(r,observed(r,"terminal",{outcome:"succeeded"})),/Unsupported/);
  assert.throws(()=>f.j.observe(r,{state:"admitted",id:"wrong",fallback:false}),/mismatch/);
  const x=f.j.observe(r,observed(r,"terminal",{outcome:"cancelled"}));assert.equal(x.state,"cancelled");
  assert.equal(x.executionTerminal,false);assert.equal(x.fallback,false);
  assert.throws(()=>f.store.claim({...ctx,executionGeneration:"new"}),/generation/);
  assert.deepEqual(f.j.history(r.key,f.j.history(r.key)[0].seq).map(o=>o.state),["cancelled"]);
});
test("unmarked / sealed DB, alias and preexisting DB paths rejected without mutation",t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-managed-unmarked-"));t.after(()=>fs.rmSync(dir,{force:true,recursive:true}));
  const file=path.join(dir,BASENAME),real=new DatabaseSync(file);
  real.exec("CREATE TABLE maintenance_epochs (state TEXT); INSERT INTO maintenance_epochs VALUES('sealed');");real.close();
  const before=fs.readFileSync(file);
  assert.throws(()=>openIsolatedManagedStore(file),/Not an isolated/);
  assert.throws(()=>initializeIsolatedStore(file),/EEXIST/);
  assert.deepEqual(fs.readFileSync(file),before);
  const aliasDir=fs.mkdtempSync(path.join(dir,"alias-")),alias=path.join(aliasDir,BASENAME);
  fs.symlinkSync(file,alias);assert.throws(()=>openIsolatedManagedStore(alias),/Not an isolated regular/);
  assert.throws(()=>openIsolatedManagedStore(path.join(dir,"service.sqlite3")),/filename required/);
});
test("real loopback transport and SQLite journal: ACK loss reconciles, absence remains blocked, no network-held DB write lock",async t=>{
  const http=require("node:http"),{createManagedOpenCode,VERSION}=require("../opencode-managed.cjs");
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-managed-combined-")),file=path.join(dir,BASENAME);
  t.after(()=>fs.rmSync(dir,{force:true,recursive:true}));initializeIsolatedStore(file);
  const inbox=new Map(),events=[];let posts=0,loss="after",locks=0;
  const auth="Basic "+Buffer.from("test:"+"A".repeat(32)).toString("base64");
  const scope={...defaultScope};delete scope.variant;
  const base="/api/session/"+scope.sessionID;
  const server=http.createServer(async(req,res)=>{
    const url=new URL(req.url,"http://localhost");
    const j=(status,data)=>{res.writeHead(status,{"content-type":"application/json"});res.end(JSON.stringify(data));};
    if(url.pathname==="/api/info")return j(200,{version:VERSION,pid:777,urls:[origin]});
    if(req.headers.authorization!==auth)return j(401,{});
    if(url.pathname===base)return j(200,{data:{id:scope.sessionID,projectID:scope.projectID,location:{directory:scope.root},model:{providerID:scope.providerID,id:scope.modelID,variant:null}}});
    if(url.pathname===base+"/inbox")return j(200,{data:[...inbox.values()]});
    if(url.pathname.startsWith(base+"/message/"))return j(404,{});
    if(url.pathname===base+"/prompt"&&req.method==="POST"){
      posts++;
      const check=new DatabaseSync(file);
      try{check.exec("PRAGMA busy_timeout=0; BEGIN IMMEDIATE; ROLLBACK");locks++;}finally{check.close();}
      let raw="";for await(const chunk of req)raw+=chunk;
      const q=JSON.parse(raw);
      if(loss==="before"){loss=null;return req.socket.destroy();}
      const item={id:q.id,sessionID:scope.sessionID,type:"user",payload:{text:q.text,metadata:q.metadata},delivery:q.delivery};
      inbox.set(q.id,item);events.push({type:"session.inbox.enqueued",durable:{aggregateID:scope.sessionID,seq:events.length},data:{sessionID:scope.sessionID,inboxID:q.id,item:{type:"user",payload:item.payload,delivery:q.delivery}}});
      if(loss==="after"){loss=null;return req.socket.destroy();}return j(200,{data:item});
    }
    if(url.pathname==="/api/experimental/session/"+scope.sessionID+"/log"){
      const after=Number(url.searchParams.get("after")??-1);res.writeHead(200,{"Content-Type":"text/event-stream"});
      for(const event of events.filter(x=>x.durable.seq>after))res.write("data: "+JSON.stringify(event)+"\n\n");
      res.end("data: "+JSON.stringify({type:"log.synced",aggregateID:scope.sessionID,...(events.length?{seq:events.length-1}:{})})+"\n\n");return;
    }
    j(404,{});
  });
  await new Promise(r=>server.listen(0,"127.0.0.1",r));
  t.after(()=>{server.closeAllConnections();return new Promise(r=>server.close(r));});
  const port=server.address().port,origin="http://127.0.0.1:"+port;
  const owner={port,pid:777,accountScope:scope.accountScope,generation:"server_generation_1",username:"test",password:"A".repeat(32),cliVersion:VERSION,assertOwned:async(g,p,prt)=>g==="server_generation_1"&&p===777&&prt===port};
  const c={...ctx,scopeJSON:JSON.stringify([origin,VERSION,owner.generation,owner.pid,{sessionID:scope.sessionID,projectID:scope.projectID,accountScope:scope.accountScope,root:scope.root,providerID:scope.providerID,modelID:scope.modelID,variant:null}])};
  let s=openIsolatedManagedStore(file);s.claim(c);
  let journal=s.forLane(c),adapter=createManagedOpenCode(owner,journal);
  const one=intent("after","one","steer",c);
  const ok=await adapter.submit(scope,one.key,one.text,one.delivery);
  assert.equal(ok.state,"admitted");journal.observe(one,ok);assert.equal(posts,1);
  s.close();s=openIsolatedManagedStore(file);journal=s.forLane(c);adapter=createManagedOpenCode(owner,journal);
  try{
    assert.equal((await adapter.submit(scope,one.key,one.text,one.delivery)).id,one.id);assert.equal(posts,1);
    loss="before";const two=intent("before","two","steer",c),unknown=await adapter.submit(scope,two.key,two.text,two.delivery);
    assert.equal(unknown.state,"unknown");journal.observe(two,unknown);assert.equal(posts,2);
    assert.equal((await adapter.submit(scope,two.key,two.text,two.delivery)).state,"unknown");assert.equal(posts,2);
    const three=intent("fresh","three","steer",c);
    assert.equal((await adapter.submit(scope,three.key,three.text,three.delivery)).state,"unknown");assert.equal(posts,2);
    assert.equal(locks,2);assert.equal(journal.status(two.key).fallback,false);
  }finally{s.close();}
});

test("transaction failure between request insertion and observation leaves no permit",async t=>{
  const f=fixture(t),r=intent("rollback"),other=new DatabaseSync(f.file);
  try{
    other.exec("CREATE TRIGGER inject_observation_failure BEFORE INSERT ON managed_observations BEGIN SELECT RAISE(ABORT,'injected observation failure'); END");
    await assert.rejects(f.j.reserve(r),/injected observation failure/);
    assert.equal(await f.j.get(r.key),undefined);
    other.exec("DROP TRIGGER inject_observation_failure");
    assert.equal((await f.j.reserve(r)).created,true);
    assert.deepEqual(f.j.history(r.key).map(o=>o.state),["reserved"]);
  }finally{other.close();}
});

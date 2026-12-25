"use strict";
const { test }=require("node:test");
const assert=require("node:assert/strict");
const http=require("node:http");
const { createManagedOpenCode, VERSION }=require("../opencode-managed.cjs");

async function fixture(t) {
  const scope={sessionID:"ses_main",projectID:"project_1",root:"/tmp/managed-root",accountScope:"test_account_scope_0001",providerID:"opencode",modelID:"local-mock"};
  const secret="A".repeat(32), auth="Basic "+Buffer.from("test:"+secret).toString("base64");
  const state={owned:true,version:VERSION,pid:321,scope:{...scope},inbox:new Map(),messages:new Map(),posts:0,abortPosts:0,
    loss:null,abortLoss:false,events:[],authRequired:true,logTruncate:false,logMissingSync:false,logWrongAggregate:false,logUnavailable:false};
  const append=(type,fields={})=>state.events.push({type,durable:{aggregateID:scope.sessionID,seq:state.events.length,version:1},data:{sessionID:scope.sessionID,...fields}});
  const deliver=id=>{
    const item=state.inbox.get(id); assert.ok(item);
    state.inbox.delete(id); state.messages.set(id,{id,type:"user",text:item.payload.text,metadata:item.payload.metadata});
    append("session.inbox.delivered",{inboxID:id});
  };
  const server=http.createServer(async(req,res)=>{
    const u=new URL(req.url,"http://localhost"), p=u.pathname;
    function json(status,data){res.writeHead(status,{"Content-Type":"application/json"});res.end(JSON.stringify(data));}
    if(p==="/api/info")return json(200,{version:state.version,pid:state.pid,urls:[origin],paths:{tmp:"/tmp"}});
    if(state.authRequired && req.headers.authorization!==auth)return json(401,{});
    const base="/api/session/"+scope.sessionID;
    if(p===base && req.method==="GET")return json(200,{data:{id:state.scope.sessionID,projectID:state.scope.projectID,location:{directory:state.scope.root},model:{id:state.scope.modelID,providerID:state.scope.providerID}}});
    if(p===base+"/inbox")return json(200,{data:[...state.inbox.values()]});
    if(p.startsWith(base+"/message/")) {const m=state.messages.get(p.slice((base+"/message/").length));return m?json(200,{data:m}):json(404,{});}
    if(p===base+"/prompt" && req.method==="POST") {
      state.posts++; let data="";for await(const chunk of req)data+=chunk;
      const q=JSON.parse(data);
      if(state.loss==="before"){state.loss=null;return req.socket.destroy();}
      const existing=state.inbox.get(q.id);
      if(existing)return json(200,{data:existing});
      if(state.messages.has(q.id)) return json(409,{});
      const item={id:q.id,sessionID:scope.sessionID,type:"user",time:{created:1},payload:{text:q.text,metadata:q.metadata},delivery:q.delivery};
      state.inbox.set(q.id,item);append("session.inbox.enqueued",{inboxID:q.id,item:{type:item.type,delivery:item.delivery,payload:structuredClone(item.payload)}});
      if(state.loss==="delivered"){deliver(q.id);state.loss=null;return req.socket.destroy();}
      if(state.loss==="admitted"){state.loss=null;return req.socket.destroy();}
      return json(200,{data:item});
    }
    if(p===base+"/interrupt" && req.method==="POST") {
      state.abortPosts++;assert.equal(u.searchParams.get("resume"),"false");
      if(state.abortLoss)return req.socket.destroy();
      return json(200,{interrupted:true});
    }
    if(p==="/api/experimental/session/"+scope.sessionID+"/log") {
      assert.equal(u.searchParams.get("follow"),"false");
      if(state.logUnavailable)return json(404,{});
      const after=Number(u.searchParams.get("after")??-1);
      res.writeHead(200,{"Content-Type":"text/event-stream"});
      for(const event of state.events.filter(e=>e.durable.seq>after))res.write("event: message\ndata: "+JSON.stringify(JSON.stringify(event))+"\n\n");
      if(!state.logMissingSync)res.write("event: message\ndata: "+JSON.stringify({type:"log.synced",aggregateID:state.logWrongAggregate?"ses_wrong":scope.sessionID,...(state.events.length?{seq:state.events.at(-1).durable.seq}:{})})+"\n\n");
      if(state.logTruncate)res.write("event: message\ndata: {");
      return res.end();
    }
    json(404,{});
  });
  await new Promise(r=>server.listen(0,"127.0.0.1",r));
  const port=server.address().port,origin="http://127.0.0.1:"+port;
  t.after(()=>{server.closeAllConnections();return new Promise(r=>server.close(r));});
  const owner={port,pid:321,accountScope:scope.accountScope,generation:"test_process_generation_0001",username:"test",password:secret,cliVersion:VERSION,
    assertOwned:async(g,p)=>state.owned&&g==="test_process_generation_0001"&&p===321};
  // Test-only stand-in for future atomic durable service journal; reused
  // across adapter reconstruction to demonstrate protocol reconciliation.
  const rows=new Map();
  const journal={get:async key=>rows.get(key),reserve:async record=>{
    const created=!rows.has(record.key);
    if(created)rows.set(record.key,record);
    return {created,record:rows.get(record.key)};
  }};
  const make=(overrides={},j=journal)=>createManagedOpenCode({...owner,...overrides},j);
  return {scope,state,rows,make,append,deliver};
}
test("verified provider admission differs from delivery; steer/queue explicit",async t=>{
  const f=await fixture(t),a=f.make();
  const q=await a.submit(f.scope,"q","queued","queue");assert.equal(q.state,"admitted");
  const s=await a.submit(f.scope,"s","correction","steer");assert.equal(s.state,"admitted");
  assert.equal(f.state.inbox.get(q.id).delivery,"queue");assert.equal(f.state.inbox.get(s.id).delivery,"steer");
  assert.equal((await a.inspect(f.scope,"s")).state,"admitted");
  // Upstream semantics simulated, not actual model boundary proof.
  f.deliver(s.id);assert.equal((await a.inspect(f.scope,"s")).state,"delivered");
  assert.equal((await a.inspect(f.scope,"q")).state,"admitted");
  assert.equal((await a.submit(f.scope,"s","correction","steer")).state,"delivered");
  assert.equal(f.state.posts,2);
});
test("lost response after admission or delivery reconciles same id without a second POST",async t=>{
  const f=await fixture(t);let a=f.make();
  f.state.loss="admitted";const q=await a.submit(f.scope,"a","first","queue");assert.equal(q.state,"admitted");
  a=f.make();assert.equal((await a.submit(f.scope,"a","first","queue")).id,q.id);assert.equal(f.state.posts,1);
  f.state.loss="delivered";const d=await a.submit(f.scope,"d","second","steer");assert.equal(d.state,"delivered");
  assert.equal((await a.submit(f.scope,"d","second","steer")).id,d.id);
  assert.equal(f.state.posts,2);assert.equal(f.state.messages.size,1);
});
test("lost request before admission remains unknown, exact same key retry only; conflicts do not post",async t=>{
  const f=await fixture(t),a=f.make();f.state.loss="before";
  const u=await a.submit(f.scope,"lost","same","steer");assert.equal(u.state,"unknown");assert.equal(u.fallback,false);
  assert.equal((await a.submit(f.scope,"lost","changed","steer")).state,"unknown");
  assert.equal((await a.submit(f.scope,"lost","same","queue")).state,"unknown");
  assert.equal(f.state.posts,1);
  const id=f.rows.get("lost").id;
  const v=await f.make().submit(f.scope,"lost","same","steer");assert.equal(f.rows.get("lost").id,id);assert.equal(v.state,"unknown");assert.equal(f.state.posts,1);
});
test("wrong auth, root/project/session/model, process identity/version and ownership fail before POST",async t=>{
  const f=await fixture(t); const check=async(a,s=f.scope)=>assert.equal((await a.submit(s,"key","text","steer")).state,"unknown");
  await check(f.make({password:"B".repeat(32)}));
  for(const change of [{root:"/tmp/wrong"},{projectID:"other"},{sessionID:"ses_wrong"},{providerID:"other"},{modelID:"wrong"},{accountScope:"wrong_account_scope_0001"}])await check(f.make(),{...f.scope,...change});
  f.state.version="2.6.6";await check(f.make());f.state.version=VERSION;
  f.state.pid=322;await check(f.make());f.state.pid=321;
  f.state.authRequired=false;await check(f.make());f.state.authRequired=true;
  f.state.owned=false;await check(f.make());
  assert.equal(f.state.posts,0);assert.equal(f.rows.size,0);
});
test("old positive version indicates explicit queue-only capability; no automatic fallback",async t=>{
  const f=await fixture(t);const old=f.make({cliVersion:"1.18.20"});
  const x=await old.submit(f.scope,"old","test","steer");assert.deepEqual([x.state,x.fallback,x.queueOnly],["unsupported",false,true]);
  const y=await f.make({cliVersion:"2.7.0"}).submit(f.scope,"new","test","steer");assert.deepEqual([y.state,y.fallback],["unknown",false]);
  const a=f.make();assert.equal((await a.submit(f.scope,"reserved","test","steer")).state,"admitted");
  const z=await old.submit(f.scope,"reserved","test","steer");assert.deepEqual([z.state,z.fallback],["unknown",false]);assert.equal(f.state.posts,1);
});
test("exact replay cursor resumes without duplicates; gap or truncated stream cannot advance",async t=>{
  const f=await fixture(t),a=f.make();const m=await a.submit(f.scope,"s","correction","steer");f.deliver(m.id);
  const l=await a.readLog(f.scope,-1);assert.equal(l.state,"observed");assert.equal(l.cursor,1);assert.equal(l.events[1].inboxID,m.id);
  f.append("session.execution.succeeded");const r=await a.readLog(f.scope,1);assert.equal(r.cursor,2);assert.deepEqual(r.events,[{type:"session.execution.succeeded",seq:2}]);
  f.state.logTruncate=true;const broken=await a.readLog(f.scope,2);assert.equal(broken.state,"unknown");assert.equal(broken.cursor,2);
  f.state.logTruncate=false;f.append("session.execution.started");f.state.events.at(-1).durable.seq=5;
  const gap=await a.readLog(f.scope,2);assert.equal(gap.state,"unknown");assert.equal(gap.cursor,2);
});
test("interrupt without exact execution CAS never sends any POST",async t=>{
  const f=await fixture(t),a=f.make();
  assert.deepEqual([(await a.interrupt(f.scope)).state,f.state.abortPosts],["unsupported",0]);
  f.state.owned=false;assert.equal((await a.interrupt(f.scope)).state,"unsupported");
  assert.equal(f.state.abortPosts,0);
});
test("provider response mismatched immutable fingerprint is unknown, never resent",async t=>{
  const f=await fixture(t),a=f.make();const p=await a.submit(f.scope,"s","text","steer");
  f.state.inbox.get(p.id).payload.metadata.uwaRequestFingerprint="bad";
  const x=await a.submit(f.scope,"s","text","steer");assert.equal(x.state,"unknown");assert.equal(f.state.posts,1);
});
test("read-only capability requires bounded synchronized log and authentic session",async t=>{
  const f=await fixture(t),a=f.make();assert.equal((await a.capability(f.scope)).state,"verified");
  for(const flag of ["logMissingSync","logWrongAggregate","logUnavailable","logTruncate"]){
    f.state[flag]=true;assert.equal((await a.submit(f.scope,flag,"text","steer")).state,"unknown");f.state[flag]=false;
  }
  assert.equal(f.state.posts,0);assert.equal(f.rows.size,0);
});
test("atomic reserve concurrent and restart: one original POST, no absence resend",async t=>{
  const f=await fixture(t),a=f.make(),b=f.make();
  const outcomes=await Promise.all([a.submit(f.scope,"race","same","steer"),b.submit(f.scope,"race","same","steer")]);
  assert.ok(outcomes.some(x=>x.state==="admitted"));assert.equal(f.state.posts,1);
  assert.equal((await f.make().inspect(f.scope,"race")).state,"admitted");
  f.state.inbox.clear();f.state.events=[];
  assert.equal((await f.make().submit(f.scope,"race","same","steer")).state,"unknown");
  assert.equal(f.state.posts,1);
  assert.equal((await f.make({generation:"test_process_generation_0002"}).submit(f.scope,"race","same","steer")).state,"unknown");
  assert.equal(f.state.posts,1);
});
test("durable full replay preserves exact admission, delivery and cancellation only",async t=>{
  const f=await fixture(t),a=f.make();
  const x=await a.submit(f.scope,"x","exact","steer");f.state.inbox.delete(x.id);
  assert.equal((await a.inspect(f.scope,"x")).state,"admitted");
  f.append("session.inbox.delivered",{inboxID:x.id});f.append("session.execution.succeeded");
  assert.equal((await a.inspect(f.scope,"x")).state,"delivered");
  const y=await a.submit(f.scope,"y","cancel","queue");f.state.inbox.delete(y.id);f.append("session.inbox.cancelled",{inboxID:y.id});
  const terminal=await a.inspect(f.scope,"y");assert.deepEqual([terminal.state,terminal.outcome],["terminal","cancelled"]);
  assert.equal(f.state.posts,2);
});
test("unexpected external delivery mutation or extra attachments remain unknown",async t=>{
  const f=await fixture(t),a=f.make();const x=await a.submit(f.scope,"x","exact","steer");
  f.append("session.inbox.delivery.changed",{inboxID:x.id,delivery:"queue"});
  assert.equal((await a.inspect(f.scope,"x")).state,"unknown");
  const y=await a.submit(f.scope,"y","exact","queue");f.state.inbox.get(y.id).payload.files=[{}];
  assert.equal((await a.inspect(f.scope,"y")).state,"unknown");
  assert.equal(f.state.posts,2);
});
test("disk-backed test journal survives reconstruction and preserves lost-ACK permit",async t=>{
  const f=await fixture(t),fs=require("node:fs/promises"),path=require("node:path"),os=require("node:os");
  const {createHash,randomUUID}=require("node:crypto");
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"uwa-managed-journal-"));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  // Disposable test journal, not a production durable storage implementation.
  const reopen=()=>{
    const address=k=>path.join(dir,createHash("sha256").update(k).digest("hex"));
    const get=async key=>{try{return JSON.parse(await fs.readFile(address(key),"utf8"));}catch(e){if(e.code!=="ENOENT")throw e;return undefined;}};
    return {get,reserve:async record=>{
      const temp=path.join(dir,randomUUID()),h=await fs.open(temp,"wx",0o600);
      try{await h.writeFile(JSON.stringify(record));await h.sync();}finally{await h.close();}
      let created=false;
      try{try{await fs.link(temp,address(record.key));created=true;}catch(e){if(e.code!=="EEXIST")throw e;}
        const d=await fs.open(dir,"r");try{await d.sync();}finally{await d.close();}
        return {created,record:await get(record.key)};
      }finally{await fs.unlink(temp);}
    }};
  };
  f.state.loss="admitted";
  const a=f.make({},reopen()),x=await a.submit(f.scope,"disk","persisted","steer");
  assert.equal(x.state,"admitted");assert.equal(f.state.posts,1);
  f.state.loss="before";const lost=await a.submit(f.scope,"missing","persisted","steer");
  assert.equal(lost.state,"unknown");assert.equal(f.state.posts,2);
  const b=f.make({},reopen());
  assert.equal((await b.submit(f.scope,"disk","persisted","steer")).id,x.id);
  assert.equal((await b.submit(f.scope,"missing","persisted","steer")).state,"unknown");
  assert.equal(f.state.posts,2);
});

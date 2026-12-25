// Actual deterministic Bot sender processes; owner only reads existing
// primary linkage, not a synthetic queue or inserted message fixture.
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),{DatabaseSync}=require("node:sqlite");
const backend=require("../backend.cjs"),channel=require("../remote-channel.cjs");
module.exports=async ({a,b,owner,wait,dir,aProof,bProof})=>{
  const call=(side,op,extra={})=>backend.request({op,target:side.ssh,root:side.binding.root,binding:side.binding,
    serverRequired:true,...(op==="remotePrimaryView"?{expectedServer:side===a?aProof:bProof}:{}),...extra});
  const root=a.binding.root,recipient=owner("a","bot","create","--name","Z Inbox Disabled","--engine","opencode","--inbox-root","off");
  const sender=owner("a","bot","create","--name","Z Inbox Sender","--engine","opencode","--inbox-root","off");
  const primary=owner("a","session","primary",recipient.id,"--root",root),senderPrimary=owner("a","session","primary",sender.id,"--root",root);
  const view=(extra={})=>call(a,"remotePrimaryView",{primaryId:primary.id,botId:recipient.id,...extra});
  for(const name of ["FIRST","SECOND"]){
    const started=owner("a","bot","start",sender.id,"--root",root,"--prompt","INCOMING_SEND_"+name+"_"+recipient.id,"--background","--key","incoming-sender-"+name);
    const file=path.join(root,"incoming-sent-"+name+".json");
    await wait(()=>{
      const row=owner("a","task","get",started.id);
      if(["failed","cancelled","unknown"].includes(row.state))throw Error("Actual incoming sender "+name+" ended "+row.state);
      return fs.existsSync(file)&&row.state==="completed";
    });
  }
  const ids=["FIRST","SECOND"].flatMap(name=>JSON.parse(fs.readFileSync(path.join(root,"incoming-sent-"+name+".json"))));
  assert.equal(ids.length,21);assert.equal(new Set(ids).size,21);
  console.log("incoming fixture: 21 actual unique local submissions complete");
  const initial=await view(),summary=initial.incomingQueue;
  assert.equal(summary.total,21);assert.equal(summary.rows.length,20);
  assert.deepEqual(summary.rows.map(r=>r.id),ids.slice(0,20));assert(!initial.messages.some(m=>m.id===ids[0]),"oldest pending is outside latest history");
  assert(summary.rows.every(r=>r.sourceKind==="local"&&r.sourceName===sender.name&&r.delivery==="manual"&&r.reasonCode==="inbox-disabled"));
  assert(!JSON.stringify(summary).includes("INCOMING_PRIVATE"));
  assert.equal(initial.queue.length,0);
  // An ordinary bound/typed view not using a verified current proof does
  // not let client infer new summary or zero.
  const ordinary=await backend.request({op:"remotePrimaryView",target:a.ssh,root,binding:a.binding,serverRequired:true,primaryId:primary.id,botId:recipient.id});
  assert(!Object.hasOwn(ordinary,"incomingQueue"));
  const sourceView=await view({primaryId:senderPrimary.id,botId:sender.id});
  assert.equal(sourceView.incomingQueue.total,0);
  const task=await call(a,"remoteTaskCreate",{primaryId:primary.id,botId:recipient.id,requestKey:"incoming-independent"});
  assert.equal((await view({primaryId:task.id})).incomingQueue,null);
  const beforeDenied=channel.stats.requests;
  await assert.rejects(view({expectedServer:{...aProof,created:aProof.created-1}}),/Expected current Server/);
  assert.equal(channel.stats.requests,beforeDenied);
  await assert.rejects(view({botId:sender.id}),/identity mismatch/);
  await assert.rejects(view({binding:{...a.binding,branch:"wrong-branch"}}),/base or branch changed/);
  const otherRoot=path.join(root,"incoming-other-root");fs.mkdirSync(otherRoot);
  await assert.rejects(view({root:otherRoot,binding:{...a.binding,root:otherRoot}}),/identity mismatch/);

  await assert.rejects(call(b,"remotePrimaryView",{primaryId:primary.id,botId:recipient.id}),/not registered|identity mismatch/);
  const hold=await call(a,"remotePrimaryEnqueue",{primaryId:primary.id,botId:recipient.id,requestKey:"incoming-owner-hold",body:"INCOMING_HOLD_LOCAL"});
  const holdFile=path.join(root,"incoming-hold-starts"),release=path.join(root,"incoming-release-LOCAL");
  await wait(()=>fs.existsSync(holdFile));
  const waiting=await call(a,"remotePrimaryEnqueue",{primaryId:primary.id,botId:recipient.id,requestKey:"incoming-owner-wait",body:"INCOMING_OWNER_WAIT"});
  try{
    const both=await view();
    assert.equal(both.incomingQueue.total,21);
    assert.equal(both.queue.filter(q=>q.state==="pending").length,1);
    assert.equal(both.queue.find(q=>q.state==="pending").id,waiting.id);
    assert(both.incomingQueue.rows.every(r=>r.delivery==="manual"&&r.reasonCode==="inbox-disabled"));
    console.log("incoming fixture: actual independent owner queue held");
    owner("a","bot","update",recipient.id,"--inbox-root",root);
    const busy=await view();
    assert(busy.incomingQueue.rows.every(r=>r.delivery==="queued"&&r.reasonCode==="recipient-busy"));
    // Simulate only an expired heartbeat on the actual held task. The
    // production service observes unknown and the resident heartbeat recovers.
    const db=new DatabaseSync(path.join(dir,"a",".uwa","service","state.sqlite"));
    db.exec("PRAGMA busy_timeout=3000");
    const id=busy.queue.find(q=>q.id===hold.id).taskId;
    try{
      let observed=false;
      for(let i=0;i<8&&!observed;i++){
        db.prepare("UPDATE tasks SET updated=0 WHERE id=? AND state='running'").run(id);
        const blocked=await view();
        observed=blocked.incomingQueue.rows.every(r=>r.delivery==="blocked"&&r.reasonCode==="execution-unknown");
        await wait(()=>db.prepare("SELECT state FROM tasks WHERE id=?").get(id).state==="running");
      }
      assert(observed,"real service must observe stale lease blocked inbox");
      console.log("incoming fixture: actual unknown observed during simulated stale lease and restored");
    }finally{db.close();}
    const alternate=path.join(dir,"a","other-repo");
    owner("a","bot","update",recipient.id,"--inbox-root",alternate);
    const unreachable=await view();
    assert(unreachable.incomingQueue.rows.every(r=>r.delivery==="unreachable"&&r.reasonCode==="inbox-workspace-mismatch"));
  }finally{
    owner("a","bot","update",recipient.id,"--inbox-root","off");
    await call(a,"remotePrimaryWithdraw",{primaryId:primary.id,botId:recipient.id,queueId:waiting.id});
    fs.writeFileSync(release,"go");
  }
  await wait(async()=> (await view()).turns.find(t=>t.body==="INCOMING_HOLD_LOCAL"&&t.state==="completed"));
  const final=await view();
  assert.deepEqual(final.incomingQueue,summary);
  assert.equal(final.queue.length,0);
  assert.equal(fs.readFileSync(path.join(root,"incoming-sender-starts"),"utf8"),"FIRST\nSECOND\n");
  assert.equal(fs.readFileSync(holdFile,"utf8"),"LOCAL\n");
  const actual=owner("a","task","list").filter(t=>t.botId===recipient.id);
  assert.equal(actual.length,1,"only explicit owner hold executed, no incoming replay");
  console.log("PASS actual 21 local Bot incoming submissions, oldest20 outside history, independent owner queue, disabled/busy/observed stale lease/workspace mismatch eligibility, no recipient inbox execution, wrong scope/proof denied");
  return {botId:recipient.id,primaryId:primary.id,firstId:ids[0],total:21,senderId:sender.id};
};

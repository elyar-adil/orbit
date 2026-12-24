const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {execFileSync,spawnSync}=require("node:child_process");
const {service,trackedRun}=require("../service.cjs");
const cli=path.join(__dirname,"../cli.cjs");

test("Uwa private memory scopes, deduplication, source and optimistic updates", {timeout:30000}, async t=>{
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-memory-test-"));
  const state=path.join(temp,"state"),repo=path.join(temp,"repo"),other=path.join(temp,"other");
  fs.mkdirSync(repo);fs.mkdirSync(other);
  const prior=process.env.UWA_STATE_DIR;process.env.UWA_STATE_DIR=state;
  t.after(()=>{
    if(prior===undefined)delete process.env.UWA_STATE_DIR;else process.env.UWA_STATE_DIR=prior;
    fs.rmSync(temp,{recursive:true,force:true});
  });
  const call=(args,expect=0,token)=>{
    const env={...process.env};
    if(token!==undefined)env.UWA_BOT_TOKEN=token;else delete env.UWA_BOT_TOKEN;
    const r=spawnSync(process.execPath,[cli,...args],{env,encoding:"utf8"});
    assert.equal(r.status,expect,r.stdout+r.stderr);return JSON.parse(r.stdout);
  };
  const a=call(["bot","create","--name","Alice","--engine","opencode","--memory","Identity preference"]);
  const b=call(["bot","create","--name","Bob","--engine","codex"]);
  assert.equal(a.memoryPolicy,"manual");
  const put=(bot,scope,key,body,...extra)=>call(["memory","put","--bot",bot.id,"--scope",scope,"--key",key,"--body",body,...extra]);
  const personal=put(a,"personal","preference","owner reference", "--source","User provided");
  const peer=put(b,"personal","preference","PEER_PRIVATE");
  const duplicate=put(a,"personal","different key","owner reference");
  assert.equal(duplicate.id,personal.id);
  assert.equal(duplicate.deduplicated,true);
  assert.equal(personal.createdBy,"owner");
  assert.equal(personal.createdTaskId,null);
  assert.match(call(["memory","put","--bot",a.id,"--key","preference","--body","changed"],1).error,/version conflict/);
  const revised=put(a,"personal","preference","OWNER_PERSONAL","--record",personal.id,"--version","1");
  assert.equal(revised.version,2);
  assert.equal(revised.source,"User provided");
  assert.equal(revised.id,personal.id);
  assert.equal(call(["memory","search","--bot",a.id,"--query","owner_personal"])[0].id,personal.id);
  const project=put(a,"project","convention","PROJECT_ONE","--root",repo);
  const p2=put(a,"project","convention","PROJECT_TWO","--root",other);
  assert.notEqual(project.id,p2.id);
  assert.equal(call(["memory","list","--bot",a.id,"--scope","project","--root",repo])[0].id,project.id);
  let token,finish;
  const run=trackedRun({botId:a.id,agent:a.agent,root:fs.realpathSync(repo),sessionId:"stable-session",prompt:"manual request"},()=>{},(q,emit)=>{
    token=q.serviceCredential;finish=emit;
    assert(!q.prompt.includes("OWNER_PERSONAL"));
    return {kill(){}};
  });
  assert.ok(token);
  for(const args of [
    ["memory","list","--bot",b.id],
    ["memory","list","--scope","project","--root",other],
    ["memory","list","--scope","session","--task",run.id],
    ["memory","get",peer.id],
    ["memory","get",p2.id],
    ["memory","delete",personal.id,"--version","2"],
    ["memory","put","--key","preference","--body","overwrite","--record",personal.id,"--version","2"],
    ["bot","update",a.id,"--memory-policy","inject"]
  ])assert.ok(call(args,1,token).error,args.join(" "));
  assert.equal(call(["memory","list"],0,token)[0].id,personal.id);
  assert.equal(call(["memory","list","--scope","project"],0,token)[0].id,project.id);
  const task=call(["memory","put","--scope","task","--key","result","--body","TASK_PRIVATE","--source","observed run"],0,token);
  const session=call(["memory","put","--scope","session","--key","context","--body","SESSION_ONE"],0,token);
  const botNote=call(["memory","put","--scope","personal","--key","self","--body","BOT_CREATED"],0,token);
  assert.equal(task.createdTaskId,run.id);
  assert.equal(task.createdBy,"bot");assert.equal(task.taskId,run.id);
  assert.equal(session.sessionId,"stable-session");
  const changed=call(["memory","put","--scope","personal","--key","self","--body","BOT_UPDATED","--record",botNote.id,"--version","1"],0,token);
  assert.equal(changed.updatedTaskId,run.id);assert.equal(changed.version,2);
  assert.equal(changed.id,botNote.id);
  finish({done:true,exitCode:0});
  assert.match(call(["memory","list"],1,token).error,/expired/);
  assert.equal(call(["memory","list","--scope","task","--bot",a.id,"--task",run.id])[0].id,task.id);
  assert.equal(call(["memory","list","--scope","session","--bot",a.id,"--task",run.id])[0].id,session.id);
  const switched=call(["bot","update",a.id,"--engine","codex","--memory-policy","inject"]);
  assert.equal(switched.id,a.id);assert.equal(switched.memory,"Identity preference");
  let nextToken,nextFinish;
  const next=trackedRun({botId:a.id,agent:"codex",root:fs.realpathSync(repo),sessionId:"stable-session",prompt:"next request"},()=>{},(q,emit)=>{
    nextToken=q.serviceCredential;nextFinish=emit;
    for(const value of ["OWNER_PERSONAL","PROJECT_ONE","SESSION_ONE","BOT_UPDATED"])assert(q.prompt.includes(value));
    for(const value of ["PEER_PRIVATE","PROJECT_TWO","TASK_PRIVATE"])assert(!q.prompt.includes(value));
    return {kill(){}};
  });
  assert.ok(nextToken);assert.notEqual(next.id,run.id);
  assert.equal(call(["memory","list","--scope","session"],0,nextToken)[0].id,session.id);
  assert.equal(call(["memory","list","--scope","task"],0,nextToken).length,0);
  assert.ok(call(["memory","get",task.id],1,nextToken).error);
  nextFinish({done:true,exitCode:0});
  let offToken,offFinish;
  call(["bot","update",a.id,"--memory-policy","off"]);
  trackedRun({botId:a.id,agent:"codex",root:fs.realpathSync(other),prompt:"off request"},()=>{},(q,emit)=>{
    offToken=q.serviceCredential;offFinish=emit;
    assert.equal(q.prompt,"off request");
    return {kill(){}};
  });
  assert.match(call(["memory","list"],1,offToken).error,/disabled/);
  offFinish({done:true,exitCode:0});
  assert.equal(call(["memory","list","--bot",a.id]).length,2);
  assert.match(call(["memory","delete",personal.id,"--bot",a.id,"--version","1"],1).error,/version conflict/);
  assert.equal(call(["memory","delete",personal.id,"--bot",a.id,"--version","2"]).deleted,true);
  assert.ok(call(["memory","get",personal.id,"--bot",a.id],1).error);
  const old=put(a,"personal","aba","old");
  call(["memory","delete",old.id,"--bot",a.id,"--version","1"]);
  const fresh=put(a,"personal","aba","new");
  assert.notEqual(old.id,fresh.id);
  assert.match(call(["memory","put","--bot",a.id,"--key","aba","--body","stale edit","--record",old.id,"--version","1"],1).error,/record identity conflict/);
  assert.equal(call(["memory","get",fresh.id,"--bot",a.id]).body,"new");
  assert.equal(service("bot.delete",{id:a.id}),true);
  assert.ok(call(["memory","get",project.id,"--bot",a.id],1).error);
  assert.equal(call(["memory","get",peer.id,"--bot",b.id]).body,"PEER_PRIVATE");
});

test("named CLI and detached daemon inject only opted-in scopes across engine changes", {timeout:30000}, async t=>{
  if(process.platform==="win32")return; // actual executable fixture uses Unix shebang
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-memory-daemon-"));
  const repo=path.join(temp,"repo"),other=path.join(temp,"other");
  fs.mkdirSync(repo);fs.mkdirSync(other);
  const state=path.join(temp,"state"),home=path.join(temp,"home");
  fs.mkdirSync(home);
  const native=[".claude/CLAUDE.md",".codex/AGENTS.md",".config/opencode/AGENTS.md"];
  for(const file of native){const full=path.join(home,file);fs.mkdirSync(path.dirname(full),{recursive:true});fs.writeFileSync(full,"PROVIDER_NATIVE_SENTINEL "+file);}
  const env={...process.env,UWA_STATE_DIR:state,HOME:home,PATH:temp+path.delimiter+process.env.PATH};
  delete env.UWA_BOT_TOKEN;
  const run=(args,expect=0)=>{
    const r=spawnSync(process.execPath,[cli,...args],{env,encoding:"utf8",timeout:15000});
    assert.equal(r.status,expect,r.stdout+r.stderr);return JSON.parse(r.stdout);
  };
  t.after(()=>{
    try{run(["service","stop"]);}catch{}
    fs.rmSync(temp,{recursive:true,force:true});
  });
  // No model/API requests; independent fixture executables consume the actual
  // prompt and query the real task-bound uwa executable.
  for(const engine of ["codex","opencode"])fs.writeFileSync(path.join(temp,engine),`#!/usr/bin/env node
const fs=require("node:fs"),{execFileSync}=require("node:child_process");
let prompt="";
process.stdin.setEncoding("utf8").on("data",s=>prompt+=s).on("end",()=>{
  const uwa=(args)=>JSON.parse(execFileSync("uwa",args,{encoding:"utf8"}));
  const who=uwa(["bot","whoami"]);
  const notes=uwa(["memory","list","--scope","personal"]);
  fs.writeFileSync("observed.json",JSON.stringify({who,prompt,notes,engine:${JSON.stringify(engine)}}));
  console.log(JSON.stringify({type:"item.completed",item:{type:"agent_message",text:"done"}}));
});
`,{mode:0o755});
  const a=run(["bot","create","--name","Persistent","--engine","opencode","--memory-policy","inject"]);
  const b=run(["bot","create","--name","Other","--engine","codex"]);
  run(["memory","put","--bot",a.id,"--key","personal","--body","PERSONAL_RECORD"]);
  run(["memory","put","--bot",a.id,"--scope","project","--root",repo,"--key","project","--body","WORKSPACE_RECORD"]);
  run(["memory","put","--bot",b.id,"--key","peer","--body","HIDDEN_PEER"]);
  const first=run(["bot","start",a.id,"--root",repo,"--prompt","first actual run"]);
  assert.equal(first.state,"completed");
  const observed=()=>JSON.parse(fs.readFileSync(path.join(repo,"observed.json"),"utf8"));
  assert.equal(observed().engine,"opencode");
  assert.equal(observed().who.botId,a.id);
  assert(observed().prompt.includes("PERSONAL_RECORD")&&observed().prompt.includes("WORKSPACE_RECORD"));
  assert(!observed().prompt.includes("HIDDEN_PEER"));
  run(["bot","update",a.id,"--engine","codex"]);
  const second=run(["bot","start",a.id,"--root",repo,"--prompt","second actual run","--background","--key","memory-daemon-once"]);
  for(let i=0;i<50;i++){
    if(run(["task","get",second.id]).state==="completed")break;
    await new Promise(r=>setTimeout(r,100));
  }
  assert.equal(run(["task","get",second.id]).state,"completed");
  assert.equal(observed().engine,"codex");
  assert.equal(observed().who.botId,a.id);
  assert(observed().prompt.includes("PERSONAL_RECORD")&&observed().prompt.includes("WORKSPACE_RECORD"));
  assert(!observed().prompt.includes("HIDDEN_PEER"));
  assert.equal(run(["bot","start",a.id,"--root",repo,"--prompt","second actual run","--background","--key","memory-daemon-once"]).id,second.id);
  run(["service","stop"]);
  run(["service","start"]);
  const third=run(["bot","start",a.id,"--root",other,"--prompt","new workspace","--background","--key","memory-daemon-second"]);
  for(let i=0;i<50;i++){
    if(run(["task","get",third.id]).state==="completed")break;
    await new Promise(r=>setTimeout(r,100));
  }
  assert.equal(run(["task","get",third.id]).state,"completed");
  const separate=JSON.parse(fs.readFileSync(path.join(other,"observed.json"),"utf8"));
  assert(separate.prompt.includes("PERSONAL_RECORD"));
  assert(!separate.prompt.includes("WORKSPACE_RECORD")&&!separate.prompt.includes("HIDDEN_PEER"));
  assert.equal(separate.notes[0].body,"PERSONAL_RECORD");
  assert(!separate.prompt.includes("PROVIDER_NATIVE_SENTINEL"));
  for(const file of native)assert.equal(fs.readFileSync(path.join(home,file),"utf8"),"PROVIDER_NATIVE_SENTINEL "+file);
});
test("running pre-upgrade daemon is not silently reused for new memory policy", {timeout:10000}, async t=>{
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-memory-stale-daemon-"));
  const prior=process.env.UWA_STATE_DIR;
  process.env.UWA_STATE_DIR=temp;
  const server=require("node:net").createServer(socket=>{
    socket.once("data",()=>socket.end(JSON.stringify({value:{runtime:"old-runtime",active:1}})+"\n"));
  });
  t.after(async()=>{
    await new Promise(resolve=>server.close(resolve));
    if(prior===undefined)delete process.env.UWA_STATE_DIR;else process.env.UWA_STATE_DIR=prior;
    fs.rmSync(temp,{recursive:true,force:true});
  });
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  fs.writeFileSync(path.join(temp,"daemon.json"),JSON.stringify({version:1,port:server.address().port,token:"a".repeat(64)}),{mode:0o600});
  await assert.rejects(require("../daemon-client.cjs").ensure(),/runtime version changed/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(temp,"daemon.json"),"utf8")).token,"a".repeat(64));
  assert(!fs.existsSync(path.join(temp,"daemon.log")));
});

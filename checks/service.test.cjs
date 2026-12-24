const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");
const { once } = require("node:events");
const cli = path.join(__dirname, "..", "cli.cjs");
const backend = require("../backend.cjs");
const { service } = require("../service.cjs");

test("headless CLI and desktop API share durable identities and task lifecycle", {timeout: 15000}, async t => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(),"uwa-service-"));
  const state = path.join(temp,"state"), repo = path.join(temp,"repo");
  fs.mkdirSync(repo);
  const prior = process.env.UWA_STATE_DIR;
  process.env.UWA_STATE_DIR = state;
  t.after(() => {
    if (prior === undefined) delete process.env.UWA_STATE_DIR;
    else process.env.UWA_STATE_DIR = prior;
    fs.rmSync(temp,{recursive:true,force:true});
  });
  const env = {...process.env, PATH: temp + path.delimiter + process.env.PATH};
  const call = (args, status = 0) => {
    const result = spawnSync(process.execPath,[cli,...args],{env,encoding:"utf8"});
    assert.equal(result.status,status,result.stderr + result.stdout);
    return JSON.parse(result.stdout);
  };
  const desktop = (method,data) => backend.request({op:"service",method,data});
  const bot = call(["bot","create","--name","Alpha","--engine","opencode"]);
  assert.deepEqual(await desktop("bot.list"),[bot]);
  const imported = {id:"old-id",name:"Beta",agent:"codex",memory:"Keep"};
  await desktop("bot.import",{profiles:[imported]});
  assert.equal(call(["bot","get","old-id"]).memory,"Keep");
  await desktop("bot.delete",{id:"old-id"});
  await desktop("bot.import",{profiles:[imported]});
  assert.equal(call(["bot","list"]).length,1);
  assert.ok(call(["bot","create","--name","Alpha","--engine","codex"],1).error);
  assert.ok(call(["bot","get","missing"],1).error);
  if(process.platform === "win32") return; // UNIX fixture adapter; catalog assertions are cross-platform.
  fs.writeFileSync(path.join(temp,"opencode"),`#!/usr/bin/env node
let text = "";
process.stdin.setEncoding("utf8").on("data",s=>text+=s).on("end",()=>{
  if(text.includes("SLOW")) {setInterval(()=>{},1000);return;}
  if(text.includes("FAIL")) {process.exitCode=4;return;}
  require("node:fs").writeFileSync("result.txt","passed");
  console.log(JSON.stringify({type:"text",sessionID:"fixture-session",part:{text:"done"}}));
});`,{mode:0o755});
  const args = ["bot","start",bot.id,"--root",repo,"--prompt"];
  const result = call([...args,"write"]);
  assert.equal(result.state,"completed");
  assert.equal(result.exitCode,0);
  assert.equal(result.reply,"done");
  assert.equal(fs.readFileSync(path.join(repo,"result.txt"),"utf8"),"passed");
  assert.equal((await desktop("task.get",{id:result.id})).providerSession,"fixture-session");
  assert.equal(call(["session","list"])[0].sessionId,result.sessionId);
  const failed = call([...args,"FAIL"],1);
  assert.equal(failed.exitCode,4);
  assert.equal(failed.state,"failed");

  const slow = spawn(process.execPath,[cli,...args,"SLOW"],{env,stdio:["ignore","pipe","pipe"]});
  let output="", err="";
  slow.stdout.on("data",s=>output+=s);
  slow.stderr.on("data",s=>err+=s);
  const closed = once(slow,"close");
  t.after(()=>slow.kill("SIGKILL"));
  let running;
  for(let i=0;i<50;i++){
    running = (await desktop("task.list")).find(x=>x.state==="running");
    if(running) break;
    await new Promise(r=>setTimeout(r,100));
  }
  assert.ok(running);
  assert.equal(call(["bot","stop",running.id]).state,"cancelling");
  const [code] = await closed;
  assert.equal(code,1,err);
  assert.equal(JSON.parse(output).state,"cancelled");
  assert.equal(service("task.get",{id:running.id}).state,"cancelled");
  assert.equal(call(["task","list"]).length,3);
});

test("named Bot capability is task-bound, discoverable, restricted and revoked", {timeout: 10000}, async t => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(),"uwa-identity-"));
  const prior = process.env.UWA_STATE_DIR;
  process.env.UWA_STATE_DIR = path.join(temp,"state");
  t.after(() => {
    if (prior === undefined) delete process.env.UWA_STATE_DIR;
    else process.env.UWA_STATE_DIR = prior;
    fs.rmSync(temp,{recursive:true,force:true});
  });
  const {trackedRun} = require("../service.cjs");
  const a = service("bot.create",{name:"Alice",agent:"codex",role:"coordinator"});
  const b = service("bot.create",{name:"Bob",agent:"opencode",role:"developer",memory:"private test preference"});
  const owner = service("bot.whoami");
  const env = {...process.env};
  const call = (args, status=0, additional={}) => {
    const r=spawnSync(process.execPath,[cli,...args],{env:{...env,...additional},encoding:"utf8"});
    assert.equal(r.status,status,r.stdout + r.stderr);
    return JSON.parse(r.stdout);
  };
  assert.equal(call(["bot","whoami"]).nodeId,owner.nodeId);
  let token, doneEvent, callback;
  const handle = trackedRun({botId:a.id,agent:a.agent,root:temp,origin:"cli"}, e=>doneEvent=e,(q,emit)=>{
    token=q.serviceCredential;callback=emit;return {kill(){}};
  });
  const credential = {credential:token};
  const discovered = call(["bot","discover"],0,{UWA_BOT_TOKEN:token});
  const peer = discovered.find(x=>x.id===b.id);
  assert.equal(peer.role,"developer");
  assert.deepEqual(peer.capabilities,["chat","structured-events","workspace","cancel-request"]);
  assert.equal(peer.nodeId,owner.nodeId);
  assert.equal(peer.status,"idle");
  assert.equal(Object.hasOwn(peer,"memory"),false);
  assert.equal(discovered.find(x=>x.id===a.id).status,"running");
  const actor=call(["bot","whoami"],0,{UWA_BOT_TOKEN:token});
  assert.equal(actor.botId,a.id);
  assert.equal(actor.taskId,handle.id);
  assert.throws(()=>service("bot.discover",{senderId:b.id},credential),/identity mismatch/);
  let finishPeer;
  const peerTask=trackedRun({botId:b.id,agent:b.agent,root:temp,origin:"cli"},()=>{},(q,emit)=>{finishPeer=emit;return {kill(){}};});
  assert.throws(()=>service("task.get",{id:peerTask.id},credential),/access denied/);
  assert.equal(service("task.list",{},credential).length,1);
  finishPeer({done:true,exitCode:0});
  for (const args of [["bot","get",b.id],["bot","list"],["bot","create","--name","Fake","--engine","codex"],["bot","start",b.id,"--root",temp,"--prompt","fake"]])
    assert.match(call(args,1,{UWA_BOT_TOKEN:token}).error,/owner operation/);
  assert.match(call(["bot","discover"],1,{UWA_BOT_TOKEN:"fake"}).error,/credential/);
  assert.equal(call(["task","list"],0,{UWA_BOT_TOKEN:token})[0].id,handle.id);
  callback({done:true,exitCode:0});
  assert.equal(doneEvent.state,"completed");
  assert.match(call(["bot","whoami"],1,{UWA_BOT_TOKEN:token}).error,/expired/);
  assert.equal(call(["bot","discover"]).find(x=>x.id===a.id).status,"idle");

  if(process.platform === "win32") return;
  fs.writeFileSync(path.join(temp,"codex"),`#!/usr/bin/env node
process.stdin.resume();
process.stdin.on("end",()=>{
  const result=require("node:child_process").execFileSync(process.execPath,[${JSON.stringify(cli)},"bot","whoami"],{encoding:"utf8"});
  console.log(JSON.stringify({type:"item.completed",item:{type:"agent_message",text:result}}));
});`,{mode:0o755});
  const result=call(["bot","start",a.id,"--root",temp,"--prompt","Identity"],0,{PATH:temp+path.delimiter+env.PATH});
  assert.equal(JSON.parse(result.reply).botId,a.id);
  assert.equal(JSON.parse(result.reply).taskId,result.id);
});

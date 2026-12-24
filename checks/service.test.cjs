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

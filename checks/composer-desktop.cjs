// Actual desktop app and detached provider fixture. Simulated composition
// events verify event ordering; no claim of a physical macOS IME.
const fs=require("node:fs"),path=require("node:path"),os=require("node:os");
const {spawnSync}=require("node:child_process");
const assert=require("node:assert/strict");
const electron=require("electron");
const root=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-composer-"));
const repo=path.join(root,"repo");
fs.mkdirSync(repo);
const env={...process.env,UWA_COMPOSER_FIXTURE:root,UWA_STATE_DIR:path.join(root,"service"),PATH:root+path.delimiter+process.env.PATH};
fs.writeFileSync(path.join(root,"opencode"),`#!/usr/bin/env node
if(process.argv[2]==="models"){console.log("fixture/model");process.exit(0);}
const fs=require("node:fs"),path=require("node:path"),root=process.env.UWA_COMPOSER_FIXTURE;
const log=(event,message)=>fs.appendFileSync(path.join(root,"runs.jsonl"),JSON.stringify({event,message})+"\\n");
let prompt="";
process.stdin.setEncoding("utf8").on("data",x=>prompt+=x).on("end",()=>{
  const raw=prompt.split("当前用户消息：\\n").at(-1).split("\\n\\nUwa managed memory")[0];
  log("start",raw);
  const finish=()=>{log("done",raw);console.log(JSON.stringify({type:"text",sessionID:"queue-fixture",part:{text:"RESULT "+raw}}));};
  if(["FIRST","FAIL","STOP","ROOM_FIRST","INBOX_BLOCK"].includes(raw)){
    const timer=setInterval(()=>{
      if(!fs.existsSync(path.join(root,"release-"+raw)))return;
      clearInterval(timer);
      if(raw==="FAIL"){log("fail",raw);process.exitCode=4;return;}
      finish();
    },50);
  }else setTimeout(finish,70);
});
`,{mode:0o755});
function cli(...args){
  const r=spawnSync(process.execPath,[path.join(__dirname,"../cli.cjs"),...args],{env,encoding:"utf8",timeout:10000});
  assert.equal(r.status,0,r.stdout+r.stderr);return JSON.parse(r.stdout);
}
function stage(name){
  const r=spawnSync(electron,["--no-sandbox",...(process.env.UWA_HEADLESS?["--headless","--ozone-platform=headless"]:[]),path.join(__dirname,"composer-window.cjs")],{env:{...env,UWA_COMPOSER_STAGE:name},encoding:"utf8",timeout:65000,maxBuffer:4*1024*1024});
  assert.equal(r.status,0,r.stdout+r.stderr);
  console.log(r.stdout.split("\n").filter(line=>line.startsWith("PASS")).join("\n"));
}
try{
  cli("bot","create","--name","QueueFixture","--engine","opencode");
  cli("bot","create","--name","PeerFixture","--engine","opencode");
  stage("queue");
  stage("reopen");
  const starts=fs.readFileSync(path.join(root,"runs.jsonl"),"utf8").trim().split("\n").map(JSON.parse).filter(x=>x.event==="start").map(x=>x.message);
  assert.deepEqual(starts,["FIRST","Q1","Q3","FAIL","AFTER_FAIL_1","AFTER_FAIL_2","STOP","AFTER_STOP","ROOM_FIRST","@PeerFixture ROOM_SECOND","INBOX_BLOCK","USER_AFTER_INBOX"]);
  assert(!starts.includes("Q2"));
  console.log("PASS complete Electron restart restored paused FIFO and preserved draft, actual fixture launches never repeated or reordered");
}finally{
  try{cli("service","stop");}catch(error){console.error(error.message);}
  fs.rmSync(root,{recursive:true,force:true});
}

// Actual local Electron and resident daemon sharing the same durable remote
// owner task lane. No user host/model. A fixture delays one real preflight
// read and one real denial response; it never forges admission or task state.
const {app,dialog}=require("electron");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path"),cp=require("node:child_process"),assert=require("node:assert/strict");
const root=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-owner-lane-")),repo=path.join(root,"repo");fs.mkdirSync(repo);
const git=(...args)=>cp.execFileSync("git",["-C",repo,...args],{encoding:"utf8"}).trim();
git("init","-q","--initial-branch=main");git("-c","user.name=Fixture","-c","user.email=fixture@example.invalid","commit","--allow-empty","-qm","fixture");
app.setPath("userData",path.join(root,"profile"));app.setPath("appData",root);app.setPath("home",root);
process.env.UWA_STATE_DIR=path.join(root,"service");process.env.PATH=root+path.delimiter+process.env.PATH;process.env.UWA_OWNER_FIXTURE=root;
dialog.showOpenDialog=async()=>({filePaths:[repo],canceled:false});
fs.writeFileSync(path.join(root,"opencode"),`#!/usr/bin/env node
if(process.argv[2]==='models'){console.log('fixture/model');process.exit(0)}
const fs=require('node:fs'),path=require('node:path'),root=process.env.UWA_OWNER_FIXTURE;
let prompt='';process.stdin.setEncoding('utf8').on('data',s=>prompt+=s).on('end',()=>{
 const marker=(prompt.match(/(?:HOLD|LOCAL)_[A-Z_]+/g)||[]).at(-1);if(!marker)throw Error('unexpected fixture prompt');
 fs.appendFileSync(path.join(root,'starts'),marker+'\\n');fs.appendFileSync(path.join(process.cwd(),'side-effect'),marker+'\\n');
 const finish=()=>{if(marker==='LOCAL_PROVIDER_FAILURE'){console.error('Bot has an active or unconfirmed remote owner execution (busy)');process.exitCode=4;return;}console.log(JSON.stringify({type:'text',part:{text:'RESULT_'+marker}}));};
 if(marker.startsWith('HOLD_')){const timer=setInterval(()=>{if(fs.existsSync(path.join(root,'release-'+marker))){clearInterval(timer);finish()}},40);}else finish();
});`,{mode:0o755});
const {service}=require("../service.cjs"),daemon=require("../daemon-client.cjs"),backend=require("../backend.cjs");
const bot=service("bot.create",{name:"OwnerFixture",agent:"opencode"}),other=service("bot.create",{name:"OtherFixture",agent:"opencode"});
const primary=service("primary.ensure",{botId:bot.id,root:repo}),otherPrimary=service("primary.ensure",{botId:other.id,root:repo});
const binding={nodeId:primary.nodeId,root:repo,repoRoot:repo,base:git("rev-parse","HEAD"),branch:"main"},scope={id:primary.id,botId:bot.id,binding};
const starts=()=>fs.existsSync(path.join(root,"starts"))?fs.readFileSync(path.join(root,"starts"),"utf8").trim().split("\n"):[];
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(fn,message,limit=12000){const end=Date.now()+limit;for(;;){const result=await fn();if(result)return result;if(Date.now()>end)throw Error(message);await pause(75)}}
const task=id=>service("task.get",{id});
async function hold(marker){
 await daemon.ensure();const context=service("primary.desktopTaskCreate",{...scope,key:"create-"+marker});
 const entry=service("primary.queueEnqueue",{...scope,id:context.id,key:"run-"+marker,body:marker});
 assert.equal(context.state,"created");assert.equal(entry.state,"pending");
 const running=await until(()=>{const v=service("primary.desktopView",{...scope,id:context.id}).queue.find(x=>x.id===entry.id);return v?.state==="running"&&v.taskId&&starts().includes(marker)?v:null},"actual owner task not running: "+marker);
 assert.equal(task(running.taskId).origin,"desktop-remote-task");assert.equal(task(running.taskId).sessionId,context.id);assert.notEqual(context.id,primary.id);
 return {...running,marker};
}
async function release(held){fs.writeFileSync(path.join(root,"release-"+held.marker),"go");await until(()=>task(held.taskId).state==="completed","owner task did not finish: "+held.marker)}
let armed,delayed,installed=0,denials=[],suspended,readGroup;
const request=backend.request;
backend.request=async q=>{
 const value=await request(q);
 if(armed&&q.op==="service"&&q.method==="task.list"){
   const g=await readGroup(primary.id),entry=g?.bots[0].messageQueue?.[0];
   if(entry?.text===armed.text&&entry.state==="pending"){
     const a=armed;armed=null;assert(!value.some(t=>t.botId===bot.id&&["running","cancelling","unknown"].includes(t.state)));
     a.held=await hold(a.marker);installed++;return value; // genuinely previously read idle snapshot
   }
 }
 return value;
};
const open=daemon.open;
daemon.open=(q,emit)=>open(q,event=>{
 if(event.localQueueAdmissionDenied){
   denials.push({q:{requestKey:q.requestKey,botId:q.botId,sessionId:q.sessionId},e:event});
   if(q.prompt.includes("LOCAL_STOP_RACE")){assert(!delayed);delayed=()=>emit(event);return;}
 }
 emit(event);
});
let finished=false;async function finish(code,error){
 if(finished)return;finished=true;clearTimeout(watchdog);if(error)console.error(error);
 if(suspended)try{process.kill(suspended,"SIGCONT")}catch{}
 for(const marker of starts().filter(x=>x.startsWith("HOLD_")))fs.writeFileSync(path.join(root,"release-"+marker),"go");
 try{await until(async()=>!(await daemon.request("status")).active,"fixture daemon still active",6000);await daemon.request("stop");}catch(e){if(!code){console.error(e);code=1}}
 fs.rmSync(root,{recursive:true,force:true});app.exit(code);
}
const watchdog=setTimeout(()=>void finish(1,Error("local owner queue deadline")),120000);
app.on("browser-window-created",(_,w)=>{
 const c=w.webContents,js=code=>c.executeJavaScript(code);c.on("console-message",(_,d)=>console.log(d.message));
 const wait=code=>until(()=>js(code),"UI did not reach "+code);
 readGroup=id=>js(`new Promise((resolve,reject)=>{const q=indexedDB.open('orbit-team',1);q.onerror=()=>reject(q.error);q.onsuccess=()=>{const db=q.result,r=db.transaction('tasks').objectStore('tasks').get(${JSON.stringify(id)});r.onerror=()=>reject(r.error);r.onsuccess=()=>{db.close();resolve(r.result)}}})`);
 const openPrimary=async id=>{await js(`document.querySelector('[data-card-id="${id}"] .primary-thread .thread').click()`);await wait(`!!document.querySelector('[data-card-id="${id}"] .primary-thread.selected-thread')`)};
 const fill=text=>js(`{const b=document.querySelector('#brief');b.value=${JSON.stringify(text)};b.dispatchEvent(new Event('input',{bubbles:true}));}`);
 const send=async text=>{await fill(text);await js("document.querySelector('#dispatch').click()");await wait("!document.querySelector('#brief').value")};
 const find=async text=>until(async()=>{const g=await readGroup(primary.id);return g?.bots[0].messageQueue?.find(x=>x.text===text&&x.state==="pending")},"pending original missing: "+text);
 const key=entry=>`chat-queue:${primary.id}:${primary.id}:${entry.id}`;
 const lookup=entry=>service("task.request",{requestKey:key(entry),botId:bot.id,sessionId:primary.id,root:repo}).task;
 const reason=text=>wait(`document.querySelector('.queuePause')?.textContent.includes(${JSON.stringify(text)})`);
 const done=async entry=>until(()=>{const t=lookup(entry);return t?.state==="completed"?t:null},"local exact original not finished: "+entry.text);
 const count=marker=>starts().filter(x=>x===marker).length;
 const noTask=entry=>{assert.equal(lookup(entry),null);assert.equal(count(entry.text),0)};
 const resume=()=>js("document.querySelector('.queuePause button').click()");
 const empty=()=>wait("document.querySelector('#sendQueue').hidden && document.querySelector('#stopDispatch').hidden");
 async function reload(){const finished=new Promise(resolve=>c.once('did-finish-load',resolve));c.reload();await finished;await wait("!document.body.classList.contains('starting')&&document.querySelectorAll('#records [data-card-id]').length>=2");await openPrimary(bot.id);}
 c.once("did-finish-load",async()=>{try{
   await wait("!document.body.classList.contains('starting')&&document.querySelectorAll('#records [data-card-id]').length>=2");
   await js("document.querySelector('#openLocal').click()");await wait("document.querySelector('#projectName').title.endsWith('/repo')");await openPrimary(bot.id);
   // Preflight sees an already active independent remote owner task. A
   // different Bot remains independent; the affected Bot supports FIFO and withdrawal.
   const h=await hold("HOLD_PREFLIGHT");await send("LOCAL_PREFLIGHT");const first=await find("LOCAL_PREFLIGHT");await reason("Bot 正在执行其他任务");noTask(first);
   await send("LOCAL_WITHDRAW");const withdraw=await find("LOCAL_WITHDRAW");await fill("KEEP_DRAFT");
   await js(`document.querySelector('[data-queue-id="${withdraw.id}"] [data-queue-action=withdraw]').click()`);await wait("document.querySelector('#brief').value==='KEEP_DRAFT\\n\\nLOCAL_WITHDRAW'");noTask(withdraw);
   await openPrimary(other.id);await send("LOCAL_OTHER");await until(()=>service("task.list").some(t=>t.botId===other.id&&t.sessionId===otherPrimary.id&&t.state==="completed"),"other Bot incorrectly blocked");
   await openPrimary(bot.id);await release(h);const accepted=await done(first);await empty();assert.equal(count(first.text),1);assert.equal(count("LOCAL_OTHER"),1);assert.equal(await js("document.querySelector('#brief').value"),"KEEP_DRAFT\n\nLOCAL_WITHDRAW");
   assert.equal((await readGroup(primary.id)).bots[0].log.filter(x=>x.kind==="user"&&x.queueId===first.id&&x.taskId===accepted.id).length,1);
   // Race after a truthful idle snapshot: actual daemon claims the remote
   // task before UI admission. Only the real scoped typed rejection requeues.
   const race={text:"LOCAL_RACE",marker:"HOLD_RACE"};armed=race;await send(race.text);await until(()=>denials.length===1,"real daemon denial not observed");const original=await find(race.text);await reason("Bot 正在执行其他任务");
   assert.equal(installed,1);assert.equal(denials[0].q.requestKey,key(original));assert.deepEqual(denials[0].e.localQueueAdmissionDenied,{requestKey:key(original),botId:bot.id,sessionId:primary.id,root:repo,state:"running"});noTask(original);
   await send("LOCAL_AFTER_RACE");const after=await find("LOCAL_AFTER_RACE");await release(race.held);await done(original);await done(after);await empty();assert.equal(count(original.text),1);assert.equal(count(after.text),1);assert(starts().indexOf(original.text)<starts().indexOf(after.text));
   // Stop while the already-proved rejection is still in flight to renderer.
   // The original remains pending but must require explicit resume, not auto launch.
   const stopRace={text:"LOCAL_STOP_RACE",marker:"HOLD_STOP_RACE"};armed=stopRace;await send(stopRace.text);await until(()=>!!delayed,"actual denial not delayed");await wait("!document.querySelector('#stopDispatch').hidden");await js("document.querySelector('#stopDispatch').click()");delayed();delayed=null;
   const stopped=await find(stopRace.text);await reason("已停止当前回复");assert.equal(denials[1].q.requestKey,key(stopped));noTask(stopped);await release(stopRace.held);await pause(1500);noTask(stopped);await resume();await done(stopped);await empty();assert.equal(count(stopped.text),1);
   // Restart loses the watcher by design. Persisted pending intent and draft
   // remain exact; no auto-admission after daemon restarts until explicit resume.
   const restart=await hold("HOLD_RESTART");await send("LOCAL_RESTART");const pending=await find("LOCAL_RESTART");await reason("Bot 正在执行其他任务");await fill("RESTART_DRAFT");await reload();await reason("重新打开应用，确认后继续");noTask(pending);await release(restart);
   await until(async()=>!(await daemon.request("status")).active,"daemon active before restart");const oldPid=(await daemon.request("status")).pid;await daemon.request("stop");await until(()=>!fs.existsSync(path.join(process.env.UWA_STATE_DIR,"daemon.json")),"daemon stop incomplete");const fresh=await daemon.ensure();assert.notEqual(fresh.pid,oldPid);
   await pause(1500);noTask(pending);assert.equal(await js("document.querySelector('#brief').value"),"RESTART_DRAFT");await resume();await done(pending);await empty();assert.equal(count(pending.text),1);
   // Only the disposable fixture daemon is paused. Advance its actual lease
   // clock and let production expire() observe unknown; no direct state write.
   const unknown=await hold("HOLD_UNKNOWN");await send("LOCAL_UNKNOWN");const uncertain=await find("LOCAL_UNKNOWN");await reason("Bot 正在执行其他任务");
   suspended=(await daemon.request("status")).pid;process.kill(suspended,"SIGSTOP");
   const {DatabaseSync}=require('node:sqlite'),db=new DatabaseSync(path.join(process.env.UWA_STATE_DIR,'state.sqlite'));try{db.exec('PRAGMA busy_timeout=3000');db.prepare('UPDATE tasks SET updated=0 WHERE id=?').run(unknown.taskId);}finally{db.close()}
   assert.equal(task(unknown.taskId).state,"unknown");await reason("Bot 运行状态未知，请先核对");noTask(uncertain);process.kill(suspended,"SIGCONT");suspended=null;await release(unknown);await pause(1500);noTask(uncertain);await resume();await done(uncertain);await empty();assert.equal(count(uncertain.text),1);
   // A provider can produce identical busy error text after real admission.
   // It must stay a terminal failure, not trigger a queue re-admission.
   await send("LOCAL_PROVIDER_FAILURE");await until(()=>service("task.list").some(t=>t.botId===bot.id&&t.state==="failed"&&t.origin==="desktop"),"provider failure not recorded");await empty();await pause(1500);assert.equal(count("LOCAL_PROVIDER_FAILURE"),1);assert.equal(denials.length,2);
   assert.deepEqual(starts(),["HOLD_PREFLIGHT","LOCAL_OTHER","LOCAL_PREFLIGHT","HOLD_RACE","LOCAL_RACE","LOCAL_AFTER_RACE","HOLD_STOP_RACE","LOCAL_STOP_RACE","HOLD_RESTART","LOCAL_RESTART","HOLD_UNKNOWN","LOCAL_UNKNOWN","LOCAL_PROVIDER_FAILURE"]);
   assert.deepEqual(fs.readFileSync(path.join(repo,"side-effect"),"utf8").trim().split("\n"),starts());
   console.log("PASS real Electron local owner queue parity: independent actual owner hold, truthful stale preflight typed denial with absent original task/key, same-key once and FIFO, other Bot unaffected, withdrawal/draft, Stop/reload/daemon restart explicit resume, simulated expiry unknown pause, provider error not requeued; exact 13 starts and side effects");await finish(0);
 }catch(error){await finish(1,error)}});
});
require("../main.cjs");

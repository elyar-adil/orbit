// Actual Electron reading-position acceptance; disposable synthetic DB and provider.
// No renderer monkey patch, network, paid provider or user history.
const {app,dialog}=require("electron"),fs=require("node:fs"),os=require("node:os"),path=require("node:path"),assert=require("node:assert/strict");
const {DatabaseSync}=require("node:sqlite");
const root=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-reading-")),repo=path.join(root,"repo");
fs.mkdirSync(repo);fs.writeFileSync(path.join(repo,"README.md"),"# Synthetic reading fixture");
app.setPath("userData",path.join(root,"profile"));app.setPath("appData",root);app.setPath("home",root);
process.env.UWA_STATE_DIR=path.join(root,"service");
dialog.showOpenDialog=async()=>({filePaths:[repo],canceled:false});
process.env.UWA_READING_FIXTURE=root;
fs.writeFileSync(path.join(root,"opencode"), `#!/usr/bin/env node
if(process.argv[2]==="models"){console.log("fixture/model");process.exit(0)}
if(process.argv.includes("--version")){console.log("fixture 1.0");process.exit(0)}
const fs=require("node:fs"),path=require("node:path"),root=process.env.UWA_READING_FIXTURE;
let prompt="";
process.stdin.setEncoding("utf8").on("data",s=>prompt+=s).on("end",()=>{
  if(!prompt.includes("READING_STREAM_TEST"))process.exit(91);
  fs.appendFileSync(path.join(root,"starts"),"reading-stream\\n");
  const emit=(marker)=>console.log(JSON.stringify({type:"text",part:{text:marker+"\\n"+("Neutral streamed line.\\n").repeat(45)}}));
  emit("STREAM_FIRST");
  let phase=0;
  const timer=setInterval(()=>{
    if(phase===0&&fs.existsSync(path.join(root,"phase-two"))){phase=1;emit("STREAM_MORE");}
    if(phase===1&&fs.existsSync(path.join(root,"phase-three"))){phase=2;emit("STREAM_MID");}
    if(phase===2&&fs.existsSync(path.join(root,"phase-four"))){phase=3;emit("STREAM_LAST");}
    if(fs.existsSync(path.join(root,"finish-stream"))){clearInterval(timer);}
  },40);
});
`,{mode:0o755});
process.env.PATH=root+path.delimiter+process.env.PATH;
const {service}=require("../service.cjs"),daemon=require("../daemon-client.cjs");
const bots=["ReadingAlpha","ReadingBeta","ReadingFixtureSender"].map(name=>service("bot.create",{name,agent:"opencode"}));
const primary=bots.slice(0,2).map(bot=>service("primary.ensure",{botId:bot.id,root:repo}));
const epoch=Date.now()-100000;
function add(i,label,at){
  // Fixture ingress: seed only this throwaway SQLite database. The production
  // primary.read must still resolve the real recipient/node/root projection.
  const db=new DatabaseSync(path.join(root,"service","state.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;BEGIN IMMEDIATE");
  try{
    const id="reading-"+i+"-"+label,body=label+" "+("Neutral synthetic line about a local reading-position fixture.\n").repeat(12);
    db.prepare("INSERT INTO messages VALUES (?,?,?,?,?,?,?,?,?)").run(id,bots[2].id,bots[i].id,id,body,"received",at,at,null);
    db.prepare("INSERT INTO message_routes (messageId,senderTaskId,root,nodeId,depth) VALUES (?,?,?,?,?)").run(id,"synthetic-sender-task",primary[i].root,primary[i].nodeId,1);
    db.prepare("INSERT INTO primary_messages VALUES (?,?)").run(id,primary[i].id);
    db.exec("COMMIT");
  }catch(e){db.exec("ROLLBACK");throw e}finally{db.close()}
}
for(let i=0;i<2;i++)for(let j=0;j<20;j++)add(i,(i?"B":"A")+"-HIST-"+String(j).padStart(2,"0"),epoch+j*1000);
assert.equal(service("primary.read",{botId:bots[0].id,root:repo}).messages.length,20);
assert.equal(service("primary.read",{botId:bots[1].id,root:repo}).messages.length,20);
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,why,ms=12000){const end=Date.now()+ms;for(;;){const result=await fn();if(result)return result;if(Date.now()>end)throw Error(why);await pause(75)}}
let finished=false;
async function finish(code,error){if(finished)return;finished=true;if(error)console.error(error);try{fs.writeFileSync(path.join(root,"finish-stream"),"go");await until(async()=>!(await daemon.request("status")).active,"fixture daemon active",6000);await daemon.request("stop")}catch(e){if(!code){console.error(e);code=1}}clearTimeout(watchdog);fs.rmSync(root,{recursive:true,force:true});app.exit(code)}
const watchdog=setTimeout(()=>{console.error("reading fixture deadline");app.exit(2)},90000);
app.on("browser-window-created",(_,w)=>{
 const c=w.webContents,js=code=>c.executeJavaScript(code),cdp=c.debugger;
 async function wait(code){return until(()=>js(code),"UI did not reach "+code)}
 const frame=()=>js("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))");
 const log=".lane.focused .log";
 const selected=()=>js("document.querySelector('#openTabs .tab-open[aria-current=true]')?.getAttribute('aria-label')");
 const failures=[];
 const check=(label,ok,detail)=>{console.log("READING",label,JSON.stringify({ok,detail}));if(!ok)failures.push(label)};
 async function click(sel){
   const q=JSON.stringify(sel);await wait("!!document.querySelector("+q+")");
   const xy=await js("(()=>{const e=document.querySelector("+q+"),r=e.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()");
   await cdp.sendCommand("Input.dispatchMouseEvent",{type:"mousePressed",...xy,button:"left",buttons:1,clickCount:1});
   await cdp.sendCommand("Input.dispatchMouseEvent",{type:"mouseReleased",...xy,button:"left",buttons:0,clickCount:1});
 }
 async function open(i,initial=false){
   const sel=initial?'[data-card-id="'+bots[i].id+'"] .primary-thread .thread':'#openTabs .tab-open[aria-label^="'+bots[i].name+'"]';
   await click(sel);await until(async()=>(await selected())?.startsWith(bots[i].name),"wrong selected tab");
   await wait("document.querySelector("+JSON.stringify(log)+")?.innerText.includes("+JSON.stringify((i?"B":"A")+"-HIST-19")+")");
   await frame();
 }
 async function geometry(){
   return js("(()=>{const l=document.querySelector("+JSON.stringify(log)+"),r=l.getBoundingClientRect();const anchor=[...l.querySelectorAll('.msg.peer')].find(e=>e.getBoundingClientRect().bottom>r.top+8);return {top:l.scrollTop,max:l.scrollHeight-l.clientHeight,anchor:anchor?.querySelector('.peer-body')?.textContent.split(' ')[0],offset:anchor?.getBoundingClientRect().top-r.top,view:l.clientHeight,text:l.innerText}})()");
 }
 async function reader(){
   // Set reading position on a stable real message through the normal log.
   await js("(()=>{const l=document.querySelector("+JSON.stringify(log)+"),m=l.querySelectorAll('.msg.peer')[8];l.scrollTop+=m.getBoundingClientRect().top-l.getBoundingClientRect().top-25})()");
   await frame();const a=await geometry();assert(a.top>100&&a.max-a.top>100&&a.anchor);return a;
 }
 const same=(a,b)=>a.anchor===b.anchor&&Math.abs(a.offset-b.offset)<=2;
 c.once("did-finish-load",async()=>{try{
   await wait("!document.body.classList.contains('starting')&&document.querySelectorAll('#records [data-card-id]').length>=3");
   await js("document.querySelector('#openLocal').click()");await wait("document.querySelector('#projectName').title.endsWith('/repo')");
   cdp.attach("1.3");
   await open(0,true);await open(1,true);await open(0);
   const a=await reader();await open(1);const b=await reader();
   // Distinct tab-scoped anchors: no global .log id or content leakage.
   await open(0);const afterA=await geometry();
   check("A-B-A",same(a,afterA),{before:[a.top,a.anchor,a.offset],after:[afterA.top,afterA.anchor,afterA.offset]});
   assert(!afterA.text.includes("B-HIST-"));
   await open(1);const afterB=await geometry();
   check("B-A-B",same(b,afterB),{before:[b.top,b.anchor,b.offset],after:[afterB.top,afterB.anchor,afterB.offset]});
   assert(!afterB.text.includes("A-HIST-"));
   // Late historical projection: actual service read and chronological sort.
   await open(0);const beforePrepend=await reader();
   add(0,"A-HIST-PREPEND",epoch-1000);
   await wait("document.querySelector("+JSON.stringify(log)+")?.innerText.includes('A-HIST-PREPEND')");
   await frame();const afterPrepend=await geometry();
   check("history-prepend",same(beforePrepend,afterPrepend),{before:[beforePrepend.top,beforePrepend.anchor,beforePrepend.offset],after:[afterPrepend.top,afterPrepend.anchor,afterPrepend.offset]});
   await js("(()=>{const l=document.querySelector("+JSON.stringify(log)+");l.scrollTop=l.scrollHeight})()");await frame();
   add(0,"A-HIST-APPEND",epoch+50000);
   await wait("document.querySelector("+JSON.stringify(log)+")?.innerText.includes('A-HIST-APPEND')");await frame();
   const bottom=await geometry();check("follow-bottom",Math.abs(bottom.max-bottom.top)<=2,{top:bottom.top,max:bottom.max});
   const rapid=await reader();await open(1);await open(0);await open(1);await open(0);
   const restored=await geometry();check("rapid-switch",same(rapid,restored),{before:[rapid.top,rapid.anchor,rapid.offset],after:[restored.top,restored.anchor,restored.offset]});
   assert(!restored.text.includes("B-HIST-"));
   // Top is a real scroll location, not a missing snapshot.
   await js("document.querySelector("+JSON.stringify(log)+").scrollTop=0");await frame();
   await open(1);await open(0);
   const top=await geometry();check("top-switch",top.top===0,{top:top.top});
   // A height-only native resize must not move the reading anchor.
   const beforeResize=await reader(),size=await js("({w:innerWidth,h:innerHeight})");
   const targetHeight=Math.max(500,size.h-120);assert(targetHeight<size.h);
   w.setContentSize(size.w,targetHeight);await wait("innerHeight==="+targetHeight);await frame();
   const resized=await geometry();check("reader-resize",same(beforeResize,resized),{before:[beforeResize.anchor,beforeResize.offset],after:[resized.anchor,resized.offset]});
   await open(1);await open(0);const resizedSwitch=await geometry();
   check("resized-switch",same(resized,resizedSwitch),{before:[resized.anchor,resized.offset],after:[resizedSwitch.anchor,resizedSwitch.offset]});
   w.setContentSize(size.w,size.h);await wait("innerHeight==="+size.h);await frame();
   // Actual CDP drag; direct response on each trusted pointer move. Start
   // outside the thumb at 56%, so the existing centered-grab behavior applies.
   await js("document.querySelector("+JSON.stringify(log)+").scrollTop=0");await frame();
   const rail=await js("(()=>{const r=document.querySelector('.morphRail:not([hidden])').getBoundingClientRect();return {x:r.right-7,y:r.top,h:r.height}})()");
   const tickCount=await js("document.querySelectorAll('.morphTick').length");assert(tickCount>2);
   const thumbBefore=await js("parseFloat(getComputedStyle(document.querySelector('.morphThumb')).height)");
   const point=f=>({x:rail.x,y:rail.y+rail.h*f});
   await cdp.sendCommand("Input.dispatchMouseEvent",{type:"mouseMoved",...point(.56)});
   await cdp.sendCommand("Input.dispatchMouseEvent",{type:"mousePressed",...point(.56),button:"left",buttons:1,clickCount:1});
   const moves=[];
   try{for(const frac of [.2,.8,.55]){
     await cdp.sendCommand("Input.dispatchMouseEvent",{type:"mouseMoved",...point(frac),button:"left",buttons:1});
     const pos=await geometry(),expected=Math.max(0,Math.min(pos.max,frac*(pos.max+pos.view)-pos.view/2));
     moves.push({actual:pos.top,expected});
   }}finally{await cdp.sendCommand("Input.dispatchMouseEvent",{type:"mouseReleased",...point(.55),button:"left",buttons:0,clickCount:1})}
   const thumbAfter=await js("parseFloat(getComputedStyle(document.querySelector('.morphThumb')).height)");
   check("timeline-direct-drag",moves.every(m=>Math.abs(m.actual-m.expected)<6)&&thumbBefore===thumbAfter,{moves,thumbBefore,thumbAfter});
   await cdp.sendCommand("Input.dispatchMouseEvent",{type:"mouseMoved",x:500,y:100});await pause(220);
   // Retain prior timeline's reversibility and keyboard navigation checks.
   const reverse=await js(`(async()=>{const rail=document.querySelector('.morphRail');let out=[];for(const type of ['pointerenter','pointerleave','pointerenter','pointerleave']){rail.dispatchEvent(new PointerEvent(type,{clientY:200}));await new Promise(requestAnimationFrame);out.push(+rail.style.getPropertyValue('--open'))}return out})()`);
   check("timeline-reverse",reverse[0]>0&&reverse[0]<1&&reverse[1]<=reverse[0]&&reverse[2]>reverse[1]&&reverse[3]<=reverse[2],reverse);
   await js("document.querySelector('.morphRail').focus()");
   await cdp.sendCommand("Input.dispatchKeyEvent",{type:"keyDown",key:"Home",code:"Home"});await cdp.sendCommand("Input.dispatchKeyEvent",{type:"keyUp",key:"Home",code:"Home"});
   const home=await geometry();
   await cdp.sendCommand("Input.dispatchKeyEvent",{type:"keyDown",key:"End",code:"End"});await cdp.sendCommand("Input.dispatchKeyEvent",{type:"keyUp",key:"End",code:"End"});
   const end=await geometry();check("timeline-keyboard",home.top===0&&Math.abs(end.top-end.max)<=2,{home:home.top,end:end.top,max:end.max});
   // Real local daemon starts exactly one deterministic synthetic streaming
   // subprocess, gated by fixture files; no external provider access.
   await js("{const b=document.querySelector('#brief');b.value='READING_STREAM_TEST';b.dispatchEvent(new Event('input',{bubbles:true}));}");await click("#dispatch");
   await wait("document.querySelector("+JSON.stringify(log)+")?.innerText.includes('STREAM_FIRST')");await frame();
   const streamReader=await reader();fs.writeFileSync(path.join(root,"phase-two"),"go");
   await wait("document.querySelector("+JSON.stringify(log)+")?.innerText.includes('STREAM_MORE')");await frame();
   const streamAfter=await geometry();check("stream-reader",same(streamReader,streamAfter),{before:[streamReader.anchor,streamReader.offset],after:[streamAfter.anchor,streamAfter.offset]});
   // Scroll inside the actual mutable reply itself, not only an older peer.
   const replyGeometry=()=>js(`(()=>{const l=document.querySelector(${JSON.stringify(log)}),reply=[...l.querySelectorAll('.msg.reply')].find(e=>e.textContent.includes("STREAM_FIRST"));return {id:reply.dataset.readingAnchor,offset:reply.getBoundingClientRect().top-l.getBoundingClientRect().top,top:l.scrollTop,max:l.scrollHeight-l.clientHeight}})()`);
   await js(`(()=>{const l=document.querySelector(${JSON.stringify(log)}),reply=[...l.querySelectorAll('.msg.reply')].find(e=>e.textContent.includes("STREAM_FIRST"));l.scrollTop+=reply.getBoundingClientRect().top-l.getBoundingClientRect().top+150})()`);await frame();
   const insideReply=await replyGeometry();assert(insideReply.id&&insideReply.offset<0&&insideReply.max-insideReply.top>100);
   fs.writeFileSync(path.join(root,"phase-three"),"go");
   await wait("document.querySelector("+JSON.stringify(log)+")?.innerText.includes('STREAM_MID')");await frame();
   const insideAfter=await replyGeometry();check("stream-own-reply",insideReply.id===insideAfter.id&&Math.abs(insideReply.offset-insideAfter.offset)<=2,{before:insideReply,after:insideAfter});
   await js("(()=>{const l=document.querySelector("+JSON.stringify(log)+");l.scrollTop=l.scrollHeight})()");await frame();
   fs.writeFileSync(path.join(root,"phase-four"),"go");
   await wait("document.querySelector("+JSON.stringify(log)+")?.innerText.includes('STREAM_LAST')");await frame();
   const streamBottom=await geometry();check("stream-bottom",Math.abs(streamBottom.top-streamBottom.max)<=2,{top:streamBottom.top,max:streamBottom.max});
   fs.writeFileSync(path.join(root,"finish-stream"),"go");await wait("document.querySelector('#stopDispatch').hidden");await frame();
   const finishedBottom=await geometry();check("stream-finish-bottom",Math.abs(finishedBottom.top-finishedBottom.max)<=2,{top:finishedBottom.top,max:finishedBottom.max});
   assert.deepEqual(fs.readFileSync(path.join(root,"starts"),"utf8").trim().split("\n"),["reading-stream"]);
   assert.deepEqual(failures,[],"reading position regression(s)");
   console.log("PASS actual Electron conversation reading anchors");await finish(0);
 }catch(e){await finish(1,e)}});
});
require("../main.cjs");


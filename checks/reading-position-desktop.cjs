// Actual Electron reading-position baseline; synthetic isolated DB only.
// No renderer monkey patch, network, paid provider or user history.
const {app,dialog}=require("electron"),fs=require("node:fs"),os=require("node:os"),path=require("node:path"),assert=require("node:assert/strict");
const {DatabaseSync}=require("node:sqlite");
const root=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-reading-")),repo=path.join(root,"repo");
fs.mkdirSync(repo);fs.writeFileSync(path.join(repo,"README.md"),"# Synthetic reading fixture");
app.setPath("userData",path.join(root,"profile"));app.setPath("appData",root);app.setPath("home",root);
process.env.UWA_STATE_DIR=path.join(root,"service");
dialog.showOpenDialog=async()=>({filePaths:[repo],canceled:false});
fs.writeFileSync(path.join(root,"opencode"), "#!/usr/bin/env node\nif(process.argv[2]===\"models\")console.log(\"fixture/model\");else if(process.argv.includes(\"--version\"))console.log(\"fixture 1.0\");else process.exit(91);\n",{mode:0o755});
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
async function finish(code,error){if(finished)return;finished=true;if(error)console.error(error);try{await daemon.request("stop")}catch(e){if(!code){console.error(e);code=1}}clearTimeout(watchdog);fs.rmSync(root,{recursive:true,force:true});app.exit(code)}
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
   assert.deepEqual(failures,[],"reading position regression(s)");
   console.log("PASS actual Electron conversation reading anchors");await finish(0);
 }catch(e){await finish(1,e)}});
});
require("../main.cjs");


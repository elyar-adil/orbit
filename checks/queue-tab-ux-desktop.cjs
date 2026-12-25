// Actual isolated Electron/daemon acceptance for local queue controls and
// workspace tab ordering. CDP drives trusted mouse drag and keyboard input;
// synthetic provider records each actual launch/write, never a real account.
const {app,dialog}=require("electron"),fs=require("node:fs"),os=require("node:os"),path=require("node:path"),assert=require("node:assert/strict");
const root=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-queue-tab-")),repo=path.join(root,"repo");fs.mkdirSync(repo);fs.writeFileSync(path.join(repo,"README.md"),"# Fixture\nSelectable editor text\n");
app.setPath("userData",path.join(root,"profile"));app.setPath("appData",root);app.setPath("home",root);
process.env.UWA_STATE_DIR=path.join(root,"service");process.env.UWA_QUEUE_UX_FIXTURE=root;process.env.PATH=root+path.delimiter+process.env.PATH;
dialog.showOpenDialog=async()=>({filePaths:[repo],canceled:false});
fs.writeFileSync(path.join(root,"opencode"),`#!/usr/bin/env node
if(process.argv[2]==='models'){console.log('fixture/model');process.exit(0)}
const fs=require('node:fs'),path=require('node:path'),root=process.env.UWA_QUEUE_UX_FIXTURE;let prompt='';
process.stdin.setEncoding('utf8').on('data',s=>prompt+=s).on('end',()=>{
 const marker=(prompt.match(/(?:HOLD|LOCAL)_[A-Z0-9_]+/g)||[]).at(-1);if(!marker)throw Error('unexpected fixture prompt');
 fs.appendFileSync(path.join(root,'starts'),marker+'\\n');fs.appendFileSync(path.join(process.cwd(),'side-effect'),marker+'\\n');
 if(marker==='HOLD_FIRST'){const timer=setInterval(()=>{if(fs.existsSync(path.join(root,'release'))){clearInterval(timer);process.exitCode=4}},40);}else console.log(JSON.stringify({type:'text',part:{text:'RESULT_'+marker+'\\n\\n'+String.fromCharCode(96,96,96)+'text\\nselectable_code_fixture\\n'+String.fromCharCode(96,96,96)}}));
});`,{mode:0o755});
const {service}=require("../service.cjs"),daemon=require("../daemon-client.cjs");
const profiles=["QueueAlpha","QueueBeta","QueueGamma"].map(name=>service("bot.create",{name,agent:"opencode"}));
const primary=profiles.map(p=>service("primary.ensure",{botId:p.id,root:repo}));
const starts=()=>fs.existsSync(path.join(root,"starts"))?fs.readFileSync(path.join(root,"starts"),"utf8").trim().split("\n"):[];
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,why,ms=12000){const end=Date.now()+ms;for(;;){const result=await fn();if(result)return result;if(Date.now()>end)throw Error(why);await pause(75)}}
let finished=false;async function finish(code,error){if(finished)return;finished=true;clearTimeout(watchdog);if(error)console.error(error);fs.writeFileSync(path.join(root,"release"),"go");try{await until(async()=>!(await daemon.request("status")).active,"fixture daemon active",6000);await daemon.request("stop");}catch(e){if(!code){console.error(e);code=1}}fs.rmSync(root,{recursive:true,force:true});app.exit(code)}
const watchdog=setTimeout(()=>void finish(1,Error("queue/tab UX desktop deadline")),120000);
app.on("browser-window-created",(_,w)=>{
 const c=w.webContents,js=code=>c.executeJavaScript(code);c.on("console-message",(_,d)=>console.log(d.message));
 async function wait(code){try{return await until(()=>js(code),"UI did not reach "+code)}catch(error){console.error(await js("document.body.innerText.slice(-2200)"));throw error}}
 const frame=()=>js("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))");
 const readGroup=id=>js(`new Promise((resolve,reject)=>{const q=indexedDB.open('orbit-team',1);q.onerror=()=>reject(q.error);q.onsuccess=()=>{const db=q.result,r=db.transaction('tasks').objectStore('tasks').get(${JSON.stringify(id)});r.onerror=()=>reject(r.error);r.onsuccess=()=>{db.close();resolve(r.result)}}})`);
 const group=()=>readGroup(primary[0].id),pending=async()=>((await group())?.bots[0]?.messageQueue||[]).filter(x=>x.state==="pending");
 const order=async()=>((await pending()).map(x=>x.text));
 const domOrder=()=>js("[...document.querySelectorAll('#sendQueue .queueEntry[data-state=pending] .queueText')].map(e=>e.textContent)");
 const ensureOrder=async expected=>{await until(async()=>JSON.stringify(await order())===JSON.stringify(expected),"persisted queue order mismatch: "+expected);await until(async()=>JSON.stringify(await domOrder())===JSON.stringify(expected),"visible queue order mismatch: "+expected)};
 const openBot=async i=>{const sel=`[data-card-id="${profiles[i].id}"] .primary-thread .thread`;await js(`document.querySelector(${JSON.stringify(sel)}).click()`);await wait(`!!document.querySelector('[data-card-id="${profiles[i].id}"] .primary-thread.selected-thread')`)};
 const tabTitles=()=>js("[...document.querySelectorAll('#openTabs .tab-open')].map(e=>e.getAttribute('aria-label'))");
 const tabShort=async()=>((await tabTitles()).map(x=>x.split(' · ')[0]));
 const tabSelected=()=>js("document.querySelector('#openTabs .tab-open[aria-current=true]')?.getAttribute('aria-label')");
 const wantTabs=async expected=>until(async()=>JSON.stringify(await tabShort())===JSON.stringify(expected),"tab order not reached: "+expected);
 const tabSelector=name=>`#openTabs .tab-open[aria-label^="${name}"]`;
 const fill=text=>js(`{const b=document.querySelector('#brief');b.value=${JSON.stringify(text)};b.dispatchEvent(new Event('input',{bubbles:true}));}`);
 const send=async text=>{await fill(text);await js("document.querySelector('#dispatch').click()");await wait("!document.querySelector('#brief').value")};
 const byText=async text=>until(async()=>(await pending()).find(x=>x.text===text),"pending message missing: "+text);
 const selector=(entry,action)=>`#sendQueue [data-queue-id="${entry.id}"] [data-queue-action="${action}"]`;
 const act=async(entry,action)=>{const q=selector(entry,action);await wait(`!!document.querySelector(${JSON.stringify(q)})&&!document.querySelector(${JSON.stringify(q)}).disabled`);await nativeClick(q)};
 const lookup=entry=>service("task.request",{requestKey:`chat-queue:${primary[0].id}:${primary[0].id}:${entry.id}`,botId:profiles[0].id,sessionId:primary[0].id,root:repo}).task;
 const cdp=c.debugger;
 async function focus(sel){w.focus();c.focus();await js(`document.querySelector(${JSON.stringify(sel)}).focus()`);await wait(`document.hasFocus()&&document.activeElement===document.querySelector(${JSON.stringify(sel)})`)}
 async function shortcut(sel,key){await focus(sel);await cdp.sendCommand('Input.dispatchKeyEvent',{type:'keyDown',key,code:key,modifiers:1});await cdp.sendCommand('Input.dispatchKeyEvent',{type:'keyUp',key,code:key,modifiers:1});}
 async function bounds(sel){return js(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});e.scrollIntoView({block:'nearest',inline:'nearest'});const r=e.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2,left:r.left,top:r.top,width:r.width,height:r.height}})()`)}
 async function nativeClick(sel){
   await bounds(sel);await frame();const a=await bounds(sel);assert(await js(`(()=>{const e=document.querySelector(${JSON.stringify(sel)}),r=e.getBoundingClientRect();return e.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))})()`),"obscured actual click target "+sel);
   await cdp.sendCommand('Input.dispatchMouseEvent',{type:'mousePressed',x:a.x,y:a.y,button:'left',buttons:1,clickCount:1});await cdp.sendCommand('Input.dispatchMouseEvent',{type:'mouseReleased',x:a.x,y:a.y,button:'left',buttons:0,clickCount:1});
 }
 async function drag(from,to,axis){
   await focus(from);const a=await bounds(from),b=await bounds(to);await frame();
   await cdp.sendCommand('Input.setInterceptDrags',{enabled:true});
   const p=new Promise((resolve,reject)=>{const timeout=setTimeout(()=>{cdp.removeListener('message',on);reject(Error('native drag not intercepted '+from))},5000);function on(_,method,params){if(method==='Input.dragIntercepted'){clearTimeout(timeout);cdp.removeListener('message',on);resolve(params.data)}}cdp.on('message',on)});
   await cdp.sendCommand('Input.dispatchMouseEvent',{type:'mousePressed',x:a.x,y:a.y,button:'left',buttons:1,clickCount:1});
   await cdp.sendCommand('Input.dispatchMouseEvent',{type:'mouseMoved',x:a.x+Math.sign(b.x-a.x||1)*12,y:a.y+Math.sign(b.y-a.y||1)*12,button:'left',buttons:1});
   const data=await p;const x=axis==='x'?b.left+Math.max(3,b.width*.2):b.x,y=axis==='y'?b.top+Math.max(3,b.height*.2):b.y;
   await cdp.sendCommand('Input.dispatchDragEvent',{type:'dragEnter',x,y,data});await cdp.sendCommand('Input.dispatchDragEvent',{type:'dragOver',x,y,data});await cdp.sendCommand('Input.dispatchDragEvent',{type:'drop',x,y,data});
   await cdp.sendCommand('Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:'left',buttons:0,clickCount:1});await cdp.sendCommand('Input.setInterceptDrags',{enabled:false});
 }
 async function theme(value){await js("document.querySelector('#settings').click()");await wait("document.querySelector('.preferences').open");await js(`{const s=document.querySelector('select[aria-label=外观]');s.value=${JSON.stringify(value)};s.dispatchEvent(new Event('change',{bubbles:true}));document.querySelector('.preferences').close()}`);await frame();assert.equal(await js("document.body.classList.contains('light')"),value==='light')}
 async function selectText(sel){
   await bounds(sel);await frame();const box=await js(`(()=>{window.getSelection().removeAllRanges();const e=document.querySelector(${JSON.stringify(sel)}),r=document.createRange(),walker=document.createTreeWalker(e,NodeFilter.SHOW_TEXT);let text;while((text=walker.nextNode())&&!text.textContent.trim()){}if(!text)throw Error("selection target has no text");r.selectNode(text);const b=r.getBoundingClientRect();return {left:b.left,right:b.right,y:b.top+b.height/2}})()`);
   await cdp.sendCommand('Input.dispatchMouseEvent',{type:'mousePressed',x:box.left-.5,y:box.y,button:'left',buttons:1,clickCount:1});
   await cdp.sendCommand('Input.dispatchMouseEvent',{type:'mouseMoved',x:box.right+.5,y:box.y,button:'left',buttons:1});
   await cdp.sendCommand('Input.dispatchMouseEvent',{type:'mouseReleased',x:box.right+.5,y:box.y,button:'left',buttons:0,clickCount:1});
   return js("window.getSelection().toString()");
 }
 async function visual(label,width,height){
   // At narrow width the optional inspector is an overlay; close it through
   // its actual user control so the normal composer is fully actionable.
   if(width===920&&!await js("document.body.classList.contains('rightOff')"))await nativeClick("#side");
   w.setContentSize(width,height);await until(()=>js(`innerWidth===${width}&&innerHeight===${height}`),"viewport resize failed");await frame();
   const geometry=await js(`(()=>{const q=document.querySelector('#sendQueue'),l=q.querySelector('.queueList'),i=document.querySelector('#brief'),s=document.querySelector('#stopDispatch'),p=document.querySelector('#dispatch'),rect=e=>{const r=e.getBoundingClientRect();return {top:r.top,bottom:r.bottom,left:r.left,right:r.right,width:r.width,height:r.height}};return {q:rect(q),i:rect(i),s:rect(s),p:rect(p),list:[l.scrollWidth,l.clientWidth],rows:[...l.querySelectorAll('.queueEntry')].map(r=>({r:rect(r),controls:[...r.querySelectorAll('button')].map(b=>({...rect(b),hit:!b.disabled&&b.contains(document.elementFromPoint(b.getBoundingClientRect().left+b.getBoundingClientRect().width/2,b.getBoundingClientRect().top+b.getBoundingClientRect().height/2)),disabled:b.disabled}))})),spinner:getComputedStyle(document.querySelector('.processing-spinner')).animationName}})()`);
   assert(geometry.q.bottom<=geometry.i.top+1&&geometry.i.bottom<=geometry.s.top+2&&geometry.s.right<=geometry.p.left+1,label+' composer overlap');assert(geometry.list[0]<=geometry.list[1]+1,label+' queue horizontal overflow');assert(geometry.rows.every(r=>r.controls.every(b=>b.left>=r.r.left-1&&b.right<=r.r.right+1&&(b.disabled||b.hit))),label+' clipped or obscured queue controls');assert.equal(geometry.spinner,'uwa-processing-spin');
   if(process.env.UWA_QUEUE_UX_SHOTS){const shot=await c.capturePage();assert(!shot.isEmpty());fs.writeFileSync(path.join(process.env.UWA_QUEUE_UX_SHOTS,label+".png"),shot.toPNG());}
   console.log('LAYOUT',label,JSON.stringify({width,height,queue:geometry.q,scroll:geometry.list,rows:geometry.rows.length}));
 }
 async function reload(){const done=new Promise(resolve=>c.once('did-finish-load',resolve));c.reload();await done;await wait("!document.body.classList.contains('starting')&&document.querySelectorAll('#records [data-card-id]').length>=3");}
 c.once("did-finish-load",async()=>{try{
   await wait("!document.body.classList.contains('starting')&&document.querySelectorAll('#records [data-card-id]').length>=3");
   await js("document.querySelector('#openLocal').click()");await wait("document.querySelector('#projectName').title.endsWith('/repo')");
   cdp.attach('1.3');await js("window.__trustedDrags=[];for(const type of ['dragstart','drop'])document.addEventListener(type,e=>window.__trustedDrags.push({type,trusted:e.isTrusted}),true)");
   await openBot(0);await openBot(1);await openBot(2);await wantTabs(['QueueAlpha','QueueBeta','QueueGamma']);
   const activeBefore=await tabSelected();await drag(tabSelector('QueueGamma'),tabSelector('QueueAlpha'),'x');await wantTabs(['QueueGamma','QueueAlpha','QueueBeta']);assert.equal(await tabSelected(),activeBefore);
   await shortcut(tabSelector('QueueBeta'),'ArrowLeft');await wantTabs(['QueueGamma','QueueBeta','QueueAlpha']);assert.equal(await tabSelected(),activeBefore);
   if(await js("document.body.classList.contains('rightOff')"))await js("document.querySelector('#side').click()");await js("document.querySelector('#files').click()");await wait("[...document.querySelectorAll('#tree button')].some(x=>x.textContent==='README.md')");await js("[...document.querySelectorAll('#tree button')].find(x=>x.textContent==='README.md').click()");await wantTabs(['QueueGamma','QueueBeta','QueueAlpha','README.md']);assert.equal(await tabSelected(),'README.md');
   await drag(tabSelector('README.md'),tabSelector('QueueBeta'),'x');await wantTabs(['QueueGamma','README.md','QueueBeta','QueueAlpha']);assert.equal(await tabSelected(),'README.md');assert.equal(await js('window.getSelection().toString()'),'');await wait("!!document.querySelector('.ace_editor')?.env?.editor");
   await js("document.querySelector('.ace_editor').env.editor.focus()");await cdp.sendCommand('Input.dispatchKeyEvent',{type:'keyDown',key:'a',code:'KeyA',modifiers:2});await cdp.sendCommand('Input.dispatchKeyEvent',{type:'keyUp',key:'a',code:'KeyA',modifiers:2});assert((await js("document.querySelector('.ace_editor').env.editor.getSelectedText()")).includes('Selectable editor text'));
   await openBot(0);assert((await tabSelected()).startsWith('QueueAlpha'));
   await send('HOLD_FIRST');await until(()=>starts().includes('HOLD_FIRST'),"actual first provider not running");await wait("!!document.querySelector('.processing-spinner')&&document.querySelector('#stopDispatch:not([hidden])')");
   for(const text of ['LOCAL_Q1','LOCAL_Q2','LOCAL_Q3','LOCAL_Q4','LOCAL_Q5'])await send(text);
   await ensureOrder(['LOCAL_Q1','LOCAL_Q2','LOCAL_Q3','LOCAL_Q4','LOCAL_Q5']);
   const q1=await byText('LOCAL_Q1'),q2=await byText('LOCAL_Q2'),q3=await byText('LOCAL_Q3'),q4=await byText('LOCAL_Q4'),q5=await byText('LOCAL_Q5');
   // Spinner is genuinely animated and honors the platform's reduce-motion.
   await cdp.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});assert.equal(await js("getComputedStyle(document.querySelector('.processing-spinner')).animationName"),'none');await cdp.sendCommand('Emulation.setEmulatedMedia',{features:[]});
   await act(q2,'edit');const editor=selector(q2,'editor');await wait(`document.activeElement===document.querySelector(${JSON.stringify(editor)})`);if(process.env.UWA_QUEUE_UX_SHOTS){await theme('light');await frame();fs.writeFileSync(path.join(process.env.UWA_QUEUE_UX_SHOTS,'queue-edit-light.png'),(await c.capturePage()).toPNG());}await js(`{const e=document.querySelector(${JSON.stringify(editor)});e.value='LOCAL_EDITED';e.dispatchEvent(new Event('input',{bubbles:true}));}`);await act(q2,'save-edit');await ensureOrder(['LOCAL_Q1','LOCAL_EDITED','LOCAL_Q3','LOCAL_Q4','LOCAL_Q5']);assert.equal((await byText('LOCAL_EDITED')).id,q2.id);
   await shortcut(selector(q3,'move'),'ArrowUp');await ensureOrder(['LOCAL_Q1','LOCAL_Q3','LOCAL_EDITED','LOCAL_Q4','LOCAL_Q5']);
   await drag(selector(q5,'move'),`#sendQueue [data-queue-id="${q1.id}"]`,'y');await ensureOrder(['LOCAL_Q5','LOCAL_Q1','LOCAL_Q3','LOCAL_EDITED','LOCAL_Q4']);
   assert((await js(`document.querySelector(${JSON.stringify(selector(q2,'priority'))}).title`)).includes('下一条'));
   await act(q2,'priority');await ensureOrder(['LOCAL_EDITED','LOCAL_Q5','LOCAL_Q1','LOCAL_Q3','LOCAL_Q4']);assert.deepEqual(starts(),['HOLD_FIRST']);
   await act(q4,'delete');await ensureOrder(['LOCAL_EDITED','LOCAL_Q5','LOCAL_Q1','LOCAL_Q3']);await wait("!!document.querySelector('#toast button[aria-label=撤销删除待发送消息]')");await nativeClick("#toast button[aria-label=撤销删除待发送消息]");await ensureOrder(['LOCAL_EDITED','LOCAL_Q5','LOCAL_Q1','LOCAL_Q3','LOCAL_Q4']);assert.equal((await byText('LOCAL_Q4')).id,q4.id);
   await act(q4,'delete');await fill('KEEP_DRAFT');await act(q3,'withdraw');await ensureOrder(['LOCAL_EDITED','LOCAL_Q5','LOCAL_Q1']);await wait("document.querySelector('#brief').value==='KEEP_DRAFT\\n\\nLOCAL_Q3'");
   const selection=await js(`(()=>{const s=x=>getComputedStyle(document.querySelector(x)).userSelect;return {tab:s('#openTabs .tab-open u'),sidebar:s('#records .botName u'),label:s('#sendQueue .queueStatus'),message:s('.log .msg.user'),input:s('#brief')}})()`);assert.deepEqual(selection,{tab:'none',sidebar:'none',label:'none',message:'text',input:'text'});
   assert((await selectText('.log .msg.user')).includes('HOLD_FIRST'),"real message text selection failed");assert.equal(await selectText('#records .botName u'),'',"chrome label text selected");
   await focus('#brief');await js("window.__inputSelectEvents=[];document.querySelector('#brief').addEventListener('keydown',e=>{queueMicrotask(()=>window.__inputSelectEvents.push({key:e.key,ctrl:e.ctrlKey,trusted:e.isTrusted,prevented:e.defaultPrevented}))})");
   c.sendInputEvent({type:'keyDown',keyCode:'A',modifiers:['control']});c.sendInputEvent({type:'keyUp',keyCode:'A',modifiers:['control']});await frame();
   const selectedInput=await js("({text:document.querySelector('#brief').value.slice(document.querySelector('#brief').selectionStart,document.querySelector('#brief').selectionEnd),events:window.__inputSelectEvents})");console.log('INPUT_SELECTION',JSON.stringify(selectedInput));assert.equal(selectedInput.text,'KEEP_DRAFT\n\nLOCAL_Q3');assert(selectedInput.events.some(e=>e.ctrl&&e.trusted&&!e.prevented&&e.key.toLowerCase()==='a'));
   await theme('light');await visual('queue-1360-light',1360,880);await visual('queue-920-light',920,600);await theme('dark');await visual('queue-920-dark',920,600);await visual('queue-1360-dark',1360,880);
   const dragEvents=await js('window.__trustedDrags');assert(dragEvents.filter(x=>x.type==='drop'&&x.trusted).length>=3,JSON.stringify(dragEvents));console.log('PASS actual trusted queue/tab drag events',JSON.stringify(dragEvents));
   // Failure pauses the preserved queue. Restart restores edited text, exact
   // IDs/order, active durable chat; the transient editor is not reopened.
   fs.writeFileSync(path.join(root,'release'),'go');await wait("document.querySelector('.queuePause')?.textContent.includes('失败')&&document.querySelector('#stopDispatch').hidden");
   await reload();await wantTabs(['QueueGamma','QueueBeta','QueueAlpha']);assert((await tabSelected()).startsWith('QueueAlpha'));await ensureOrder(['LOCAL_EDITED','LOCAL_Q5','LOCAL_Q1']);assert.equal(await js("document.querySelector('#brief').value"),'KEEP_DRAFT\n\nLOCAL_Q3');assert.deepEqual(starts(),['HOLD_FIRST']);
   for(const entry of [q1,q2,q3,q4,q5])assert.equal(lookup(entry),null);
   assert((await js(`document.querySelector(${JSON.stringify(selector(q1,'priority'))}).title`)).includes('立即发送'));
   await act(q1,'priority');await until(()=>starts().length===4,"idle priority did not dispatch selected then preserved queue");
   await wait("document.querySelector('#sendQueue').hidden&&document.querySelector('#stopDispatch').hidden");assert.deepEqual(starts(),['HOLD_FIRST','LOCAL_Q1','LOCAL_EDITED','LOCAL_Q5']);
   await wait("[...document.querySelectorAll('.log pre code')].some(e=>e.textContent.includes('selectable_code_fixture'))");
   const code=await selectText('.log pre code');assert(code.includes('selectable_code_fixture'),"actual chat code selection failed: "+code);
   for(const entry of [q1,q2,q5])assert.equal(lookup(entry).state,'completed');for(const entry of [q3,q4])assert.equal(lookup(entry),null);
   assert.deepEqual(fs.readFileSync(path.join(repo,'side-effect'),'utf8').trim().split('\n'),starts());
   console.log('PASS actual queue edit/reorder/priority/delete+undo/withdraw, stable IDs/FIFO/reload, 4 exact executions/writes, no replay; durable chat tab order and active identity restored, ephemeral file not reopened, spinner/selection/4 viewport-theme gates');cdp.detach();await finish(0);
 }catch(error){try{if(cdp.isAttached())cdp.detach()}catch{}await finish(1,error)}});
});
require("../main.cjs");

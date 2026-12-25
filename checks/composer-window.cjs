const {app,dialog}=require("electron");
const fs=require("node:fs"),path=require("node:path"),assert=require("node:assert/strict");
const root=process.env.UWA_COMPOSER_FIXTURE,stage=process.env.UWA_COMPOSER_STAGE;
const repo=path.join(root,"repo");
app.setPath("userData",path.join(root,"profile"));
dialog.showOpenDialog=async()=>({filePaths:[repo],canceled:false});
const {service}=require("../service.cjs");
const deadline=setTimeout(()=>{console.error("Composer GUI timeout");app.exit(1)},58000);
function events(){const p=path.join(root,"runs.jsonl");return fs.existsSync(p)?fs.readFileSync(p,"utf8").trim().split("\n").map(JSON.parse):[];}
async function until(fn,message){const end=Date.now()+10000;while(!fn()){if(Date.now()>end)throw Error(message);await new Promise(r=>setTimeout(r,75));}}
app.on("browser-window-created",(_,w)=>{
  const c=w.webContents,js=code=>c.executeJavaScript(code);
  async function wait(code){const end=Date.now()+12000;while(!(await js(code))){if(Date.now()>end)throw Error("UI did not reach "+code+"\n"+await js("document.body.innerText.slice(-1800)"));await new Promise(r=>setTimeout(r,75));}}
  const fill=text=>js(`{const b=document.querySelector("#brief");b.value=${JSON.stringify(text)};b.dispatchEvent(new Event("input",{bubbles:true}));b.focus();}`);
  const send=async text=>{await fill(text);await js("document.querySelector('#dispatch').click()");await wait("!document.querySelector('#brief').value");};
  const began=message=>until(()=>events().some(x=>x.event==="start"&&x.message===message),"No launch: "+message);
  const done=message=>until(()=>events().some(x=>x.event==="done"&&x.message===message),"No finish: "+message);
  const release=message=>fs.writeFileSync(path.join(root,"release-"+message),"go");
  const count=n=>wait(`document.querySelectorAll('#sendQueue .queueEntry[data-state="pending"]').length===${n}`);
  c.once("did-finish-load",async()=>{
    try{
      if(stage==="queue"){
        await wait("Array.from(document.querySelectorAll('#records .botName')).some(b=>b.textContent.includes('QueueFixture'))");
        await js("document.querySelector('#openLocal').click()");
        await wait("document.querySelector('#projectName').title.endsWith('/repo')");
        await js("Array.from(document.querySelectorAll('#records .botName')).find(b=>b.textContent.includes('QueueFixture')).closest('.bot-card').querySelector('.newThread').click()");
        await wait("!!document.querySelector('#soloEngine')");
        await fill("");
        await js("document.querySelector('#brief').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));document.querySelector('#dispatch').click()");
        assert(!await js("document.querySelector('#toast').textContent.includes('请先填写任务')"));
        assert.equal(service("task.list").length,0);
        await fill("line");
        c.focus();
        c.sendInputEvent({type:"keyDown",keyCode:"Enter",modifiers:["shift"]});
        c.sendInputEvent({type:"char",keyCode:"\r",modifiers:["shift"]});
        c.sendInputEvent({type:"keyUp",keyCode:"Enter",modifiers:["shift"]});
        await wait("document.querySelector('#brief').value.includes('\\n')");
        assert.equal(service("task.list").length,0);
        await fill("FIRST");
        const composing=await js(`(()=>{
          const b=document.querySelector("#brief");
          b.dispatchEvent(new CompositionEvent("compositionstart",{bubbles:true,data:"F"}));
          const a=new KeyboardEvent("keydown",{key:"Enter",bubbles:true,cancelable:true,isComposing:false});
          b.dispatchEvent(a);
          b.dispatchEvent(new CompositionEvent("compositionend",{bubbles:true,data:"FIRST"}));
          const commit=new KeyboardEvent("keydown",{key:"Enter",bubbles:true,cancelable:true});
          b.dispatchEvent(commit);
          b.dispatchEvent(new KeyboardEvent("keyup",{key:"Enter",bubbles:true}));
          const win=new KeyboardEvent("keydown",{key:"Enter",bubbles:true,cancelable:true});
          Object.defineProperty(win,"keyCode",{value:229});
          b.dispatchEvent(win);
          const shift=new KeyboardEvent("keydown",{key:"Enter",shiftKey:true,bubbles:true,cancelable:true});
          b.dispatchEvent(shift);
          return {candidate:a.defaultPrevented,commit:commit.defaultPrevented,windows:win.defaultPrevented,shift:shift.defaultPrevented,text:b.value}
        })()`);
        assert.deepEqual(composing,{candidate:false,commit:true,windows:false,shift:false,text:"FIRST"});
        assert.equal(service("task.list").length,0);
        await js("document.querySelector('#brief').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}))");
        await began("FIRST");
        await wait("!document.querySelector('#stopDispatch').hidden && document.querySelector('#dispatch').dataset.icon==='arrow-up'");
        await send("Q1");await send("Q2");await send("Q3");await count(3);
        assert.equal(events().filter(e=>e.event==="start").length,1);
        await js("document.querySelector('.queueToggle').click()");
        await wait("!document.querySelector('#sendQueue .queueList')&&document.querySelector('#sendQueue').textContent.includes('3 条待发送')");
        await js("document.querySelector('.queueToggle').click()");
        await count(3);
        assert(await js(`(()=>{
          const queue=document.querySelector("#sendQueue").getBoundingClientRect();
          const input=document.querySelector("#brief").getBoundingClientRect();
          const stop=document.querySelector("#stopDispatch").getBoundingClientRect();
          const send=document.querySelector("#dispatch").getBoundingClientRect();
          const list=document.querySelector(".queueList");
          return queue.height>80&&queue.bottom<=input.top+1&&input.bottom<=stop.top+2&&stop.right<=send.left+1&&list.scrollHeight<=list.clientHeight+1;
        })()`),"Queue must not overlap the input or stop/send buttons");
        if(process.env.UWA_QUEUE_SHOT)fs.writeFileSync(process.env.UWA_QUEUE_SHOT,(await c.capturePage()).toPNG());
        await fill("KEEP_DRAFT");
        await js("Array.from(document.querySelectorAll('#sendQueue .queueEntry')).find(x=>x.textContent.includes('Q2')).querySelector('[data-queue-action=withdraw]').click()");
        await count(2);
        await wait("document.querySelector('#brief').value==='KEEP_DRAFT\\n\\nQ2'");
        release("FIRST");
        await done("Q3");
        await wait("document.querySelector('#sendQueue').hidden && document.querySelector('#stopDispatch').hidden");
        assert.equal(await js("document.querySelector('#brief').value"),"KEEP_DRAFT\n\nQ2");
        await send("FAIL");await began("FAIL");
        await send("AFTER_FAIL_1");await send("AFTER_FAIL_2");await count(2);
        await fill("RESTART_DRAFT");
        release("FAIL");
        await wait("document.querySelector('.queuePause')?.textContent.includes('失败')");
        assert(!events().some(x=>x.event==="start"&&x.message.startsWith("AFTER_FAIL")));
        await wait("document.querySelector('#stopDispatch').hidden");
        console.log("PASS actual Electron candidate Enter suppression, normal send, three pending, exact withdrawal preserving draft, serialized launches and failed-run pause");
      }else{
        await wait("document.querySelector('#sendQueue:not([hidden]) .queueEntry')");
        await count(2);
        assert.equal(await js("document.querySelector('#brief').value"),"RESTART_DRAFT");
        assert(!events().some(x=>x.event==="start"&&x.message.startsWith("AFTER_FAIL")));
        await js("document.querySelector('.queuePause button').click()");
        await done("AFTER_FAIL_2");
        await wait("document.querySelector('#sendQueue').hidden && document.querySelector('#stopDispatch').hidden");
        await send("STOP");await began("STOP");
        await send("AFTER_STOP");await count(1);
        await js("document.querySelector('#stopDispatch').click()");
        await wait("document.querySelector('.queuePause')?.textContent.includes('停止')");
        assert(!events().some(x=>x.event==="start"&&x.message==="AFTER_STOP"));
        await js("document.querySelector('.queuePause button').click()");
        await done("AFTER_STOP");await wait("document.querySelector('#sendQueue').hidden");
        // Ordinary room creation/empty Enter must not require a planned task,
        // and room turns retain the exact @ recipient while waiting.
        await js("document.querySelector('#createGroup').click()");
        await wait("!!document.querySelector('select[aria-label=添加群成员]')");
        await js(`{const s=document.querySelector("select[aria-label=添加群成员]");s.selectedIndex=1;s.dispatchEvent(new Event("change"));s.selectedIndex=1;s.dispatchEvent(new Event("change"));document.querySelector('#modal').requestSubmit();}`);
        await wait("!!document.querySelector('#roomLog')");
        await fill("");
        await js("document.querySelector('#brief').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}))");
        assert(!await js("document.querySelector('#toast').textContent.includes('请先填写任务')"));
        await send("ROOM_FIRST");await began("ROOM_FIRST");
        await send("@PeerFixture ROOM_SECOND");await count(1);
        assert(await js("document.querySelector('#sendQueue').textContent.includes('PeerFixture')"));
        release("ROOM_FIRST");await done("@PeerFixture ROOM_SECOND");
        await wait("document.querySelector('#sendQueue').hidden && document.querySelector('#stopDispatch').hidden");
        const named=service("bot.list").find(bot=>bot.name==="QueueFixture");
        const inbox=await require("../daemon-client.cjs").start({botId:named.id,agent:"opencode",root:repo,prompt:"INBOX_BLOCK",origin:"bot-inbox"});
        assert(inbox.id);
        await began("INBOX_BLOCK");
        await js("document.querySelector('button[title=\"QueueFixture · 新建任务\"]').click()");
        await wait("!!document.querySelector('#soloEngine')");
        await send("USER_AFTER_INBOX");
        await count(1);
        await wait("document.querySelector('.queuePause')?.textContent.includes('Bot 正在执行其他任务')");
        assert(!events().some(x=>x.event==="start"&&x.message==="USER_AFTER_INBOX"));
        release("INBOX_BLOCK");await done("USER_AFTER_INBOX");
        await wait("document.querySelector('#sendQueue').hidden");
        console.log("PASS restarted Electron queue/draft, explicit resume after failure/stop, separate stop button, room FIFO with captured @ recipient, named Bot inbox wait");
      }
      clearTimeout(deadline);app.exit(0);
    }catch(e){console.error(e);clearTimeout(deadline);app.exit(1);}
  });
});
require("../main.cjs");

// Real Electron window + detached daemon + task-bound CLI, with a deterministic
// local adapter. No real provider calls or user data.
const { app, dialog } = require("electron");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const assert = require("node:assert/strict"), cp = require("node:child_process");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "uwa-inbox-desktop-"));
const repo = path.join(root, "repo");
fs.mkdirSync(repo);
app.setPath("userData", root);
app.setPath("appData", root);
app.setPath("home", root);
process.env.UWA_STATE_DIR = path.join(root, "service");
dialog.showOpenDialog = async () => ({ filePaths: [repo], canceled: false });
fs.writeFileSync(path.join(root, "opencode"), `#!/usr/bin/env node
const cp=require("node:child_process");
if(process.argv[2]==="models"){console.log("fixture/model");process.exit(0);}
let prompt="";process.stdin.setEncoding("utf8").on("data",s=>prompt+=s).on("end",()=>{
  const uwa=(...args)=>JSON.parse(cp.execFileSync("uwa",args,{encoding:"utf8"}));
  let text;
  if(prompt.includes("DESKTOP_SEND")){
    const peer=uwa("bot","discover").find(bot=>bot.name==="Pico");
    const sent=uwa("message","send",peer.id,"--body","请复核缓存失效边界，并汇报验证结果。","--key","desktop-send");
    const result=uwa("message","wait",sent.id);
    if(result.state!=="completed")throw Error("recipient did not complete");
    text="Luna received: "+result.result;
  } else if(prompt.includes("请复核缓存失效边界，并汇报验证结果。")){
    const who=uwa("bot","whoami");
    if(!prompt.includes("Pico")||!who.botId)throw Error("recipient identity missing");
    text="已完成缓存失效边界检查。两个测试场景均符合预期，无需修改公共接口。";
  }else if(prompt.includes("检查构建结果"))text="构建结果已检查，测试任务完成。";
  else throw Error("unexpected model prompt: "+prompt);
  console.log(JSON.stringify({type:"text",part:{text}}));
});
`,{mode:0o755});
process.env.PATH=root+path.delimiter+process.env.PATH;
const cli=(...args)=>{
  const r=cp.spawnSync(process.execPath,[path.join(__dirname,"../cli.cjs"),...args],{
    encoding:"utf8",env:{...process.env,ELECTRON_RUN_AS_NODE:"1"},timeout:8000
  });
  assert.equal(r.status,0,r.stdout+r.stderr);return JSON.parse(r.stdout);
};
let finished=false;
function finish(code,error){
  if(finished)return;
  finished=true;clearTimeout(watchdog);
  if(error)console.error(error);
  try{cli("service","stop")}catch(e){if(!code){console.error(e);code=1;}}
  fs.rmSync(root,{recursive:true,force:true});
  app.exit(code);
}
const watchdog=setTimeout(()=>finish(1,new Error("Electron inbox timeout")),60000);
app.on("browser-window-created",(_,window)=>{
  const wc=window.webContents;
  wc.on("console-message",(_,d)=>console.log(d.message));
  const js=code=>wc.executeJavaScript(code);
  async function wait(code){
    const deadline=Date.now()+10000;
    while(!await js(code)){
      if(Date.now()>deadline)throw Error("UI did not reach "+code+"\n"+await js("document.body.innerText.slice(-1500)"));
      await new Promise(r=>setTimeout(r,100));
    }
  }
  wc.once("did-finish-load",async()=>{
    try {
      await wait("document.body.classList.contains('starting')");
      await js("document.querySelector('#openLocal').click()");
      await wait("document.querySelector('#projectName').title.endsWith('/repo')");
      const create=async name=>{
        await js(`document.querySelector('#createBot').click();document.querySelector('#modal input[name=name]').value=${JSON.stringify(name)};document.querySelector('#fields select').value='opencode';document.querySelector('#modal').requestSubmit()`);
        await wait("!document.querySelector('dialog').open");
      };
      await create("Luna");await create("Pico");
      const [luna,pico]=cli("bot","list");
      assert.equal(luna.name,"Luna");assert.equal(pico.name,"Pico");
      assert.equal(luna.inboxRoot,fs.realpathSync(repo));assert.equal(pico.inboxRoot,fs.realpathSync(repo));
      const lunaCard=`document.querySelector('[data-card-id="${luna.id}"]')`;
      const picoCard=`document.querySelector('[data-card-id="${pico.id}"]')`;
      const primary=cli("session","primary",pico.id,"--root",repo);
      assert.equal(await js(`${picoCard}.querySelectorAll('.primary-thread').length`),1);
      await js(`${lunaCard}.querySelector('.primary-thread .thread').click()`);
      await wait(`${lunaCard}.querySelector('.primary-thread.selected-thread')!==null`);
      await js("document.querySelector('#brief').value='DESKTOP_SEND';document.querySelector('#dispatch').click()");
      await wait("document.body.innerText.includes('Luna received: 已完成缓存失效边界检查。两个测试场景均符合预期，无需修改公共接口。')");
      await wait("document.querySelector('#dispatch').dataset.icon==='arrow-up'");
      const messages=cli("message","list");
      assert.equal(messages.length,1);
      assert.equal(messages[0].senderId,luna.id);assert.equal(messages[0].recipientId,pico.id);
      assert.equal(messages[0].state,"completed");assert.equal(messages[0].result,"已完成缓存失效边界检查。两个测试场景均符合预期，无需修改公共接口。");
      const task=cli("task","get",messages[0].taskId);
      assert.equal(task.botId,pico.id);assert.equal(task.origin,"bot-inbox");assert.equal(task.state,"completed");assert.equal(task.sessionId,primary.id);
      await js(`${picoCard}.querySelector('.primary-thread .thread').click()`);
      await wait("document.querySelector('.lane .log')?.innerText.includes('Luna → Pico') && document.querySelector('.lane .log').innerText.includes('请复核缓存失效边界，并汇报验证结果。') && document.querySelector('.lane .log').innerText.includes('已完成缓存失效边界检查。两个测试场景均符合预期，无需修改公共接口。')");
      // Actual peer/receipt content, timestamps and state must survive visual
      // restyling. No border stripe, filled card or indentation is permitted.
      const presentation=await js(`(()=>{const peer=document.querySelector('.log .msg.peer'),receipt=document.querySelector('.log .msg.peerReceipt'); const descriptor=e=>({border:getComputedStyle(e).borderLeftWidth,background:getComputedStyle(e).backgroundColor,padding:getComputedStyle(e).paddingLeft,x:e.getBoundingClientRect().left,body:e.querySelector('.peer-body')?.textContent,time:e.querySelector('time')?.dateTime});return {peer:descriptor(peer),receipt:descriptor(receipt),status:receipt.querySelector('.peer-status')?.dataset.state,label:peer.querySelector('.peer-label').textContent}})()`);
      assert.equal(presentation.label,"Luna → Pico");assert.equal(presentation.status,"completed");
      for(const block of [presentation.peer,presentation.receipt]){
        assert.equal(block.border,"0px");assert.equal(block.padding,"0px");assert.equal(block.background,"rgba(0, 0, 0, 0)");assert(block.time&&Date.parse(block.time)>0);
      }
      assert.equal(presentation.peer.x,presentation.receipt.x);
      assert.equal(presentation.peer.body,messages[0].body);
      assert.equal(presentation.receipt.body,messages[0].result);
      assert(!await js(`${picoCard}.querySelector('.primary-thread .removeThread')`));
      await js(`${picoCard}.querySelector('.newThread').click()`);
      await wait("!!document.querySelector('#soloEngine')");
      assert(!await js("document.querySelector('.lane .log')?.innerText.includes('请复核缓存失效边界，并汇报验证结果。')"));
      assert.equal(await js(`${picoCard}.querySelectorAll('.primary-thread').length`),1);
      await js("document.querySelector('#brief').value='检查构建结果';document.querySelector('#dispatch').click()");
      await wait("document.querySelector('.lane .log')?.innerText.includes('构建结果已检查')");
      await wait("document.querySelector('#stopDispatch').hidden");
      await js(`${picoCard}.querySelector('.primary-thread .thread').click()`);
      await wait("document.querySelector('.lane .log')?.innerText.includes('已完成缓存失效边界检查。两个测试场景均符合预期，无需修改公共接口。')");
      assert.equal(cli("session","primary",pico.id,"--root",repo).id,primary.id);
      // Simulate an existing v2.0.14 IndexedDB session. No migration may
      // promote, merge, rename or rewrite it. A reload must re-materialize
      // the same primary and retain the exact historical record.
      const oldGroup={id:"legacy-task-fixture",mode:"solo",title:"历史代码审查",profile:pico,
        p:JSON.parse(await js("localStorage.projects"))[0],time:1,
        bots:[{id:"legacy-task-bot",profileId:pico.id,agent:pico.agent,name:pico.name,color:0,log:[{kind:"reply",body:"OLD_PRIVATE_TASK",time:1}],state:"已完成"}]};
      await js(`new Promise((ok,fail)=>{const r=indexedDB.open("orbit-team",1);r.onerror=()=>fail(r.error);r.onsuccess=()=>{const d=r.result,t=d.transaction("tasks","readwrite");t.objectStore("tasks").put(${JSON.stringify(oldGroup)});t.oncomplete=()=>{d.close();ok(true)};t.onabort=()=>fail(t.error)}})`);
      const loaded=new Promise(resolve=>wc.once("did-finish-load",resolve));wc.reload();await loaded;
      await wait(`${picoCard}?.querySelectorAll('.primary-thread').length===1 && ${picoCard}.innerText.includes('历史代码审查')`);
      await js(`${picoCard}.querySelector('.primary-thread .thread').click()`);
      await wait("document.querySelector('.lane .log')?.innerText.includes('已完成缓存失效边界检查。两个测试场景均符合预期，无需修改公共接口。')");
      assert(!await js("document.querySelector('.lane .log')?.innerText.includes('OLD_PRIVATE_TASK')"));
      const restored=await js(`new Promise((ok,fail)=>{const r=indexedDB.open("orbit-team",1);r.onerror=()=>fail(r.error);r.onsuccess=()=>{const d=r.result,req=d.transaction("tasks").objectStore("tasks").get("legacy-task-fixture");req.onsuccess=()=>{d.close();ok(req.result)}}})`);
      assert.deepEqual(restored,oldGroup);
      assert.equal(cli("session","primary",pico.id,"--root",repo).id,primary.id);
      if(process.env.UWA_PRIMARY_SHOTS){
        const frame=()=>js("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))");
        const theme=async value=>{
          await js("document.querySelector('#settings').click()");
          await wait("document.querySelector('.preferences').open");
          await js(`{const s=document.querySelector('select[aria-label=外观]');s.value=${JSON.stringify(value)};s.dispatchEvent(new Event('change',{bubbles:true}));document.querySelector('.preferences').close()}`);
          await frame();
          assert.equal(await js("document.body.classList.contains('light')"),value==="light");
        };
        const capture=async label=>{
          await frame();
          const png=await wc.capturePage();
          assert(!png.isEmpty());
          fs.writeFileSync(path.join(process.env.UWA_PRIMARY_SHOTS,label+".png"),png.toPNG());
          console.log("CAPTURE",label,png.getSize());
        };
        window.setContentSize(1360,880);
        await wait("innerWidth>=1300");
        await js("if(!document.body.classList.contains('rightOff'))document.querySelector('#side').click()");
        assert(await js(`${picoCard}.querySelectorAll('.thread').length===3 && ${picoCard}.querySelector('.threadLine').classList.contains('primary-thread') && !${picoCard}.querySelector('[aria-expanded]') && ${picoCard}.querySelector('.newThread').title.includes('新建任务')`));
        await theme("light");await capture("uwa-primary-light");
        await theme("dark");await capture("uwa-primary-dark");
        window.setContentSize(920,600);await wait("innerWidth===920");
        await theme("light");await capture("uwa-primary-narrow");
      }
      await js("document.querySelector('#inbox').click()");
      await wait("document.querySelector('.inbox')?.textContent.includes('Luna → Pico · 已执行') && document.querySelector('.inbox').textContent.includes('已完成缓存失效边界检查。两个测试场景均符合预期，无需修改公共接口。')");
      console.log("PASS actual Electron-created Bots default scope, Luna→idle Pico daemon execution, task-bound wait report, persistent primary transcript, isolated task and unchanged old IndexedDB record after reload");
      finish(0);
    } catch(error){finish(1,error);}
  });
});
require("../main.cjs");

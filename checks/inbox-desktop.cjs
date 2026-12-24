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
    const sent=uwa("message","send",peer.id,"--body","DESKTOP_HELLO","--key","desktop-send");
    const result=uwa("message","wait",sent.id);
    if(result.state!=="completed")throw Error("recipient did not complete");
    text="Luna received: "+result.result;
  } else if(prompt.includes("DESKTOP_HELLO")){
    const who=uwa("bot","whoami");
    if(!prompt.includes("Pico")||!who.botId)throw Error("recipient identity missing");
    text="PICO_DESKTOP_REPLY";
  }else throw Error("unexpected model prompt: "+prompt);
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
const watchdog=setTimeout(()=>finish(1,new Error("Electron inbox timeout")),35000);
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
      await js("document.querySelector('[aria-label=\"Luna · 新会话\"]').click()");
      await wait("!!document.querySelector('#soloEngine')");
      await js("document.querySelector('#brief').value='DESKTOP_SEND';document.querySelector('#dispatch').click()");
      await wait("document.body.innerText.includes('Luna received: PICO_DESKTOP_REPLY')");
      await wait("document.querySelector('#dispatch').dataset.icon==='arrow-up'");
      const messages=cli("message","list");
      assert.equal(messages.length,1);
      assert.equal(messages[0].senderId,luna.id);assert.equal(messages[0].recipientId,pico.id);
      assert.equal(messages[0].state,"completed");assert.equal(messages[0].result,"PICO_DESKTOP_REPLY");
      const task=cli("task","get",messages[0].taskId);
      assert.equal(task.botId,pico.id);assert.equal(task.origin,"bot-inbox");assert.equal(task.state,"completed");
      await js("document.querySelector('#inbox').click()");
      await wait("document.querySelector('.inbox')?.textContent.includes('Luna → Pico · 已执行') && document.querySelector('.inbox').textContent.includes('PICO_DESKTOP_REPLY')");
      console.log("PASS actual Electron-created Bots default scope, Luna→idle Pico daemon execution, task-bound wait report, desktop receipt");
      finish(0);
    } catch(error){finish(1,error);}
  });
});
require("../main.cjs");

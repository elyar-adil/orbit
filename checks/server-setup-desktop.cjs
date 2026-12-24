// Actual Electron renderer, IPC and two disposable OpenSSH owners.
const {app}=require("electron"),fs=require("node:fs"),os=require("node:os"),path=require("node:path"),assert=require("node:assert/strict");
const f=JSON.parse(fs.readFileSync(process.env.UWA_SERVER_SETUP_FIXTURE,"utf8"));
const independent=JSON.parse(fs.readFileSync(path.join(f.dir,"receiver-key.json")));
const home=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-server-setup-gui-"));
app.setPath("userData",home);app.setPath("home",home);
process.env.UWA_STATE_DIR=path.join(home,"service");
const {service}=require("../service.cjs"),channel=require("../remote-channel.cjs");
const endpoint={target:"uwa-ci",nodeId:f.binding.nodeId};
let finished=false;
function finish(code,error){
  if(finished)return;finished=true;clearTimeout(deadline);
  if(error)console.error(error);
  channel.closeAll();fs.rmSync(home,{recursive:true,force:true});app.exit(code);
}
const deadline=setTimeout(()=>finish(1,Error("Server enrollment GUI timeout")),150000);
app.on("browser-window-created",(_,w)=>{
  const c=w.webContents,js=code=>c.executeJavaScript(code),literal=JSON.stringify;
  const wait=async code=>{
    const end=Date.now()+25000;
    while(!await js(code)){
      if(Date.now()>end)throw Error("GUI did not reach "+code+"\n"+await js("document.body.innerText.slice(0,1800)"));
      await new Promise(r=>setTimeout(r,100));
    }
  };
  const state=s=>wait(`document.querySelector('.remote-server-panel')?.dataset.serverState===${literal(s)}`);
  const click=text=>js(`[...document.querySelectorAll('.remote-server-actions button')].find(b=>b.innerText.includes(${literal(text)})).click()`);
  const input=fp=>js(`{const f=document.querySelector('#modal');f.elements.fingerprint.value=${literal(fp)};f.requestSubmit()}`);
  async function connect(target){
    await js("document.querySelector('#ssh').click()");
    await wait("document.querySelector('#modal input[name=target]')!==null && document.querySelector('dialog').open");
    await js(`{const f=document.querySelector('#modal');f.elements.target.value=${literal(target)};f.elements.root.value=${literal(f.root)};f.elements.compatibility.checked=true;f.requestSubmit()}`);
    await wait("!document.querySelector('dialog').open");
  }
  c.once("did-finish-load",async()=>{
    try{
      await connect("uwa-ci");await state("setup");
      assert.equal(service("server.lookup",endpoint),null);
      // Native confirmation is simulated; the real renderer submits nothing
      // if it is declined, then follows the actual owner's install path.
      const events=()=>fs.existsSync(path.join(f.dir,"channel-events.jsonl"))?fs.readFileSync(path.join(f.dir,"channel-events.jsonl"),"utf8").trim().split("\n").filter(Boolean).map(JSON.parse):[];
      const noRequest=name=>assert.equal(events().filter(e=>e.scenario===name).length,0,"declined/unresolved native confirmation must not submit SSH request");
      process.env.UWA_CHANNEL_CASE="native-confirm-cancel";
      await js("void(window.confirm=()=>new Promise(r=>{window.__nativeDecision=r}))");
      await click("安装");await wait("typeof window.__nativeDecision==='function'");
      await state("setup");noRequest("native-confirm-cancel");
      await js("window.__nativeDecision(false);delete window.__nativeDecision");
      await new Promise(r=>setTimeout(r,250));await state("setup");noRequest("native-confirm-cancel");
      assert.equal(service("server.lookup",endpoint),null);
      process.env.UWA_CHANNEL_CASE="native-confirm-acl-error";
      await js("void(window.confirm=()=>Promise.reject('Command plugin:dialog|message not allowed by ACL'))");
      await click("安装");await wait("document.querySelector('#toast').innerText.includes('ACL')");noRequest("native-confirm-acl-error");
      process.env.UWA_CHANNEL_CASE="native-confirm-accept";
      await js("void(window.confirm=()=>new Promise(r=>{window.__nativeDecision=r}))");
      await click("安装");await wait("typeof window.__nativeDecision==='function'");
      await state("setup");noRequest("native-confirm-accept");
      await js("window.__nativeDecision(true);delete window.__nativeDecision");
      await wait("document.querySelector('#modal input[name=fingerprint]')!==null && document.querySelector('dialog').open");
      assert(await js("document.querySelector('.server-verify-guidance').innerText.includes('独立信任')"));
      assert.equal(await js("document.querySelector('#modal input[name=fingerprint]').value"),"");
      await input("0".repeat(64));
      await wait("document.querySelector('#modal p').innerText.includes('fingerprint required')");
      assert.equal(service("server.lookup",endpoint),null);
      await input(independent.fingerprint);await wait("!document.querySelector('dialog').open");await state("ready");
      assert.equal(service("server.lookup",endpoint).fingerprint,independent.fingerprint);
      assert(await js("JSON.parse(localStorage.projects)[0].serverRequired===true"));
      await js("document.querySelector('.remoteCatalogRead').click()");
      await wait("!!document.querySelector('.remote-primary-cards [data-remote-bot-id]')");
      assert.equal(await js("document.querySelector('.remote-primary-cards [data-remote-bot-id]').dataset.remotePrimaryId"),f.primaryId);
      channel.closeAll();
      const reload=new Promise(resolve=>c.once("did-finish-load",resolve));c.reload();await reload;
      await state("ready");
      assert(!await js("document.querySelector('dialog').open"));
      assert(await js("JSON.parse(localStorage.projects)[0].serverRequired===true"));
      // Independent node with same Bot and workspace remains unpaired.
      await connect("uwa-ci-2");await state("setup");
      assert(!await js("JSON.parse(localStorage.projects)[0].serverRequired"));
      await connect("uwa-ci");await state("ready");
      // Rebound alias points to a real trusted, different SSH node; no data
      // starts flowing over a stale proof after channel reconnect.
      channel.closeAll();
      const original=process.env.UWA_SSH_CONFIG;
      process.env.UWA_SSH_CONFIG=path.join(f.dir,"rebound-client");
      await click("核对");await state("degraded");
      assert(await js("document.querySelector('.remote-server-description').innerText.includes('mismatch')"));
      process.env.UWA_SSH_CONFIG=original;channel.closeAll();
      await click("核对");await state("ready");
      // Local pin removal is not permission to downgrade historical tabs.
      channel.closeAll();service("server.unpin",endpoint);
      await click("核对");await state("repair");
      assert(!await js("[...document.querySelectorAll('.remote-server-actions button')].some(b=>b.innerText.includes('安装'))"));
      await js("document.querySelector('.remoteCatalogRead').click()");
      await wait("document.querySelector('.remote-primary-hint').innerText.includes('legacy transport disabled')");
      assert(!await js("document.querySelector('.remote-primary-cards')"));
      await click("验证指纹");await input(independent.fingerprint);await state("ready");
      console.log("PASS actual Electron guided owner authorization, independent fingerprint rejection/verification, automatic reload reconnect, same-ID other node isolation, changed-alias degraded status and no-downgrade repair");
      finish(0);
    }catch(error){finish(1,error);}
  });
});
require("../main.cjs");

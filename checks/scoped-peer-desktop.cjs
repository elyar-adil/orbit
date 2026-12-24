// Actual Electron renderer/IPC and two real disposable SSH Servers. The
// fixture deliberately loses one IPC acknowledgement AFTER real acceptance.
const {app}=require("electron"),fs=require("node:fs"),path=require("node:path"),os=require("node:os"),assert=require("node:assert/strict"),{execFileSync}=require("node:child_process");
const f=JSON.parse(fs.readFileSync(process.env.UWA_SCOPED_PEER_FIXTURE,"utf8")),a=f.address.a,b=f.address.b;
const profile=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-scoped-peer-gui-"));app.setPath("userData",profile);
const backend=require("../backend.cjs"),channel=require("../remote-channel.cjs"),realRequest=backend.request;
let dropped=null,drop=true;
backend.request=async q=>{
  const result=await realRequest(q);
  if(drop&&q.op==="remotePeerOffer"&&q.route?.target==="source-owned-b"){
    drop=false;dropped=result.id;throw Error("REMOTE_UNCONFIRMED: fixture lost IPC acknowledgement");
  }
  return result;
};
const cli=(...args)=>JSON.parse(execFileSync(process.env.UWA_FIXTURE_NODE,[path.join(__dirname,"../cli.cjs"),...args],{encoding:"utf8",timeout:30000}));
const owner=(side,...args)=>JSON.parse(execFileSync(process.env.UWA_FIXTURE_NODE,[path.join(f.dir,side,".uwa","remote-runtime","cli.cjs"),...args],{
  env:{...process.env,HOME:path.join(f.dir,side),UWA_STATE_DIR:path.join(f.dir,side,".uwa","service")},encoding:"utf8",timeout:30000}));
const pause=ms=>new Promise(r=>setTimeout(r,ms));
let finished=false;
function finish(code,error){if(finished)return;finished=true;clearTimeout(deadline);if(error)console.error(error);channel.closeAll();fs.rmSync(profile,{recursive:true,force:true});app.exit(code);}
const deadline=setTimeout(()=>finish(1,Error("remote-owner routes GUI timeout")),180000);
app.on("browser-window-created",(_,w)=>{
  const c=w.webContents,js=async x=>{try{return await c.executeJavaScript(x)}catch(e){throw Error("Renderer fixture expression failed: "+x+"; "+e.message)}},literal=JSON.stringify;
  async function wait(code){
    const until=Date.now()+20000;
    while(!await js(code)){if(Date.now()>until)throw Error("GUI did not reach "+code+"\n"+await js("document.body.innerText.slice(0,2200)"));await pause(100);}
  }
  const click=async label=>{const expr=`[...document.querySelectorAll('.peer-routes-dialog button')].find(b=>b.innerText===${literal(label)}&&!b.disabled)`;await wait(`!!(${expr})`);await js(`(${expr}).click()`);};
  const val=(selector,v)=>js(`{const x=document.querySelector(${literal(selector)});x.value=${literal(v)};x.dispatchEvent(new Event("change",{bubbles:true}));}`);
  const card=async(id,label)=>{const expr=`[...document.querySelector('[data-route-id='+CSS.escape(${literal(id)})+']')?.querySelectorAll('button')||[]].find(b=>b.innerText===${literal(label)}&&!b.disabled)`;await wait(`!!(${expr})`);await js(`(${expr}).click()`);};
  const json=async()=>JSON.parse(await js("document.querySelector('.peer-routes-dialog textarea[readonly]').value"));
  async function connect(side){
    await js("document.querySelector('#ssh').click()");
    await wait("document.querySelector('#modal input[name=target]')&&document.querySelector('dialog').open");
    await js(`{const m=document.querySelector('#modal');m.elements.target.value=${literal(side.ssh)};m.elements.root.value=${literal(side.binding.root)};m.requestSubmit()}`);
    await wait("!document.querySelector('#modal').closest('dialog').open");
    await wait("document.querySelector('.remote-server-panel')?.dataset.serverState==='ready'");
  }
  async function select(side){
    await js(`[...document.querySelectorAll('#projects button')].find(b=>b.title.includes(${literal(side.ssh)})).click()`);
    await wait(`document.querySelector('#projects .selected')?.title.includes(${literal(side.ssh)})`);
    await wait("document.querySelector('.remote-server-panel')?.dataset.serverState==='ready'");
  }
  async function panel(){
    await js("document.querySelector('.peer-routes-entry button').click()");
    await wait("!!document.querySelector('.peer-routes-dialog h4')");
  }
  async function close(){await click("关闭");await wait("!document.querySelector('.peer-routes-dialog')");}
  async function offerForm(target){
    await click("新建发信路由");await wait("document.querySelectorAll('.peer-routes-dialog select').length===2");
    assert.equal(await js("document.querySelector('.peer-routes-dialog input').value"),"");
    await val(".peer-routes-dialog select:nth-of-type(1)",a.botId).catch(()=>{});
    await js("{const s=document.querySelectorAll('.peer-routes-dialog select')[1];s.value='0';s.dispatchEvent(new Event('change',{bubbles:true}));}");
    await click("读取固定目标 Bots");await wait("document.querySelectorAll('.peer-routes-dialog select').length===3");
    assert.equal(await js("document.querySelectorAll('.peer-routes-dialog select')[2].value"),b.botId);
    await val(".peer-routes-dialog input",target);
  }
  c.once("did-finish-load",async()=>{
    try{
      await connect(a);await connect(b);await select(a);
      await panel();await offerForm("desktop-b");
      await js("void(window.confirm=()=>Promise.resolve(true))");
      await click("明确授权并生成公开描述");
      await wait("document.querySelector('.peer-route-status').innerText.includes('independently pin')");
      assert(!dropped,"desktop alias must not create a source-owned route");
      await val(".peer-routes-dialog input","source-owned-b");
      await js("void(window.confirm=()=>Promise.resolve(false))");
      await click("明确授权并生成公开描述");
      await wait("!document.querySelector('.peer-routes-dialog button.primary').disabled");
      assert(!dropped,"declined confirmation must not mutate");
      await js("void(window.confirm=()=>Promise.resolve(true))");
      await click("明确授权并生成公开描述");
      await wait("document.querySelector('.peer-route-status').innerText.includes('fixture lost IPC')");
      assert(dropped);
      const intentBefore=await js("Object.keys(localStorage).filter(k=>k.startsWith('uwa:peer-offer:')).map(k=>[k,localStorage[k]])");
      assert.equal(intentBefore.length,1);
      await close();await panel();await offerForm("source-owned-b");
      await click("明确授权并生成公开描述");await wait("!!document.querySelector('.peer-routes-dialog textarea[readonly]')");
      const offer=await json();assert.equal(offer.id,dropped);assert.equal(offer.source.nodeId,a.binding.nodeId);assert.equal(offer.destination.nodeId,b.binding.nodeId);
      assert.equal(offer.source.primaryId,a.primaryId);assert.equal(offer.destination.primaryId,b.primaryId);
      assert(!JSON.stringify(offer).includes("PRIVATE KEY")&&!Object.hasOwn(offer,"target"));
      assert.equal(await js("Object.keys(localStorage).filter(k=>k.startsWith('uwa:peer-offer:')).length"),0);
      await close();await select(b);await panel();await click("批准来信路由");
      await val(".peer-routes-dialog textarea",JSON.stringify(offer));await click("审阅并批准");
      await wait("!!document.querySelector('.peer-routes-dialog textarea[readonly]')");
      const approval=await json();assert.equal(approval.id,offer.id);
      const fp=owner("b","peer","routes").find(r=>r.id===offer.id).recipientKeyFingerprint;
      await close();await select(a);await panel();
      await card(offer.id,"激活单向路由");
      await wait("!!document.querySelector('.peer-route-body textarea')&&!document.querySelector('.peer-route-body textarea').readOnly");
      assert.equal(await js("document.querySelector('.peer-routes-dialog input').value"),"");
      await val(".peer-routes-dialog textarea",JSON.stringify(approval));await val(".peer-routes-dialog input","0".repeat(64));
      await click("验证并激活");await wait("document.querySelector('.peer-route-status').innerText.includes('fingerprint required')");
      await val(".peer-routes-dialog input",fp);await click("验证并激活");
      await wait(`document.querySelector('[data-route-id='+CSS.escape(${literal(offer.id)})+'] .peer-route-state')?.dataset.state==='paired'`);
      const sender=cli("bot","start",a.botId,"--root",a.binding.root,"--prompt","SCOPED_SEND_GUI","--background","--key","scoped-gui-task","--ssh",a.ssh,"--node",a.binding.nodeId);
      assert(sender.result?.id||sender.result?.taskId);
      const sentFile=path.join(a.binding.root,"sent-GUI.json");
      const until=Date.now()+30000;
      while(!fs.existsSync(sentFile)){if(Date.now()>until)throw Error("resident GUI source task did not send");await pause(200);}
      const sent=JSON.parse(fs.readFileSync(sentFile));
      await click("按消息 ID 核对回执");await val(".peer-routes-dialog input",sent.id);
      await click("核对同一消息");
      while(!await js("document.querySelector('[data-receipt-state]')?.dataset.receiptState==='completed'")){
        if(Date.now()>until)throw Error("actual remote receipt did not complete");
        await pause(1000);await click("核对同一消息");
      }
      assert(await js("document.querySelector('.peer-route-body').innerText.includes('REPLY_SCOPED_PEER_BODY_GUI')"));
      await click("返回路由列表");await card(offer.id,"撤销");
      await wait(`document.querySelector('[data-route-id='+CSS.escape(${literal(offer.id)})+'] .peer-route-state')?.dataset.state==='revoked'`);
      await close();await select(b);await panel();await card(offer.id,"撤销");
      await wait(`document.querySelector('[data-route-id='+CSS.escape(${literal(offer.id)})+'] .peer-route-state')?.dataset.state==='revoked'`);
      assert.equal(fs.readFileSync(path.join(b.binding.root,"received-order"),"utf8"),"SCOPED_PEER_BODY_FIRST\nSCOPED_PEER_BODY_GUI\n");
      console.log("PASS actual Electron two remote owners, blank independent alias/fingerprint, declined and wrong approval, lost IPC same-key recovery, actual remote primary receipt and bilateral revoke");
      finish(0);
    }catch(e){finish(1,e);}
  });
});
require("../main.cjs");

// Real renderer + verified SSH owner RPC, in the disposable two-node fixture.
const {app,dialog}=require("electron");
const fs=require("node:fs"),path=require("node:path"),os=require("node:os");
const assert=require("node:assert/strict"),{execFileSync}=require("node:child_process");
const fixture=JSON.parse(fs.readFileSync(process.env.UWA_REMOTE_PRIMARY_FIXTURE,"utf8"));
const root=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-remote-primary-gui-"));
const local=path.join(root,"local-repo");fs.mkdirSync(local);
app.setPath("userData",root);app.setPath("home",root);
process.env.UWA_STATE_DIR=path.join(root,"service");
dialog.showOpenDialog=async()=>({filePaths:[local],canceled:false});
const {service}=require("../service.cjs");
service("bot.import",{profiles:[{id:fixture.botId,name:"LocalSameId",agent:"opencode",inboxRoot:local}]});
let finished=false;
function finish(code,error){if(finished)return;finished=true;clearTimeout(timer);if(error)console.error(error);fs.rmSync(root,{recursive:true,force:true});app.exit(code);}
const timer=setTimeout(()=>finish(1,new Error("Remote primary GUI timeout")),65000);
app.on("browser-window-created",(_,w)=>{
  const c=w.webContents,js=code=>c.executeJavaScript(code),literal=JSON.stringify;
  async function wait(code){
    const until=Date.now()+12000;
    while(!await js(code)){
      if(Date.now()>until)throw Error("UI did not reach "+code+"\n"+await js("document.body.innerText.slice(-1500)"));
      await new Promise(r=>setTimeout(r,100));
    }
  }
  async function connect(target){
    await js("document.querySelector('#ssh').click()");
    await wait("document.querySelector('#modal input[name=target]')!==null && document.querySelector('dialog').open");
    await js(`{const f=document.querySelector('#modal');f.elements.target.value=${literal(target)};f.elements.root.value=${literal(fixture.repo)};f.requestSubmit()}`);
    await wait("!document.querySelector('dialog').open");
  }
  const remoteCard=`document.querySelector('.remote-primary-cards [data-remote-bot-id="${fixture.botId}"]')`;
  async function openRemote(){
    await js("document.querySelector('.remoteCatalogRead').click()");
    await wait(`!!${remoteCard}`);
    await js(`${remoteCard}.querySelector('.thread').click()`);
    await wait("document.querySelector('#panes section:not([hidden]) .remote-primary-view')!==null");
  }
  c.once("did-finish-load",async()=>{
    try{
      await wait("document.body.innerText.includes('LocalSameId')");
      await js("document.querySelector('#openLocal').click()");
      await wait("document.querySelector('#projectName').title.endsWith('/local-repo')");
      const p=JSON.parse(await js("localStorage.projects"))[0];
      const old={id:"old-local-task",title:"Local historical task",profile:{id:fixture.botId,name:"LocalSameId",agent:"opencode"},mode:"solo",p,time:1,bots:[{id:"old-local-bot",profileId:fixture.botId,name:"LocalSameId",agent:"opencode",color:0,state:"已完成",log:[{kind:"reply",body:"LOCAL_OLD_PRIVATE",time:1}]}]};
      await js(`new Promise((ok,fail)=>{const q=indexedDB.open("orbit-team",1);q.onerror=()=>fail(q.error);q.onsuccess=()=>{const d=q.result,t=d.transaction("tasks","readwrite");t.objectStore("tasks").put(${literal(old)});t.oncomplete=()=>{d.close();ok(true)};t.onabort=()=>fail(t.error)}})`);
      const loaded=new Promise(resolve=>c.once("did-finish-load",resolve));c.reload();await loaded;
      await wait("document.body.innerText.includes('Local historical task')");
      await connect("uwa-ci");
      await wait(`document.querySelector('#connection').title.includes(${literal(fixture.node1)})`);
      assert(!await js("document.querySelector('.remote-primary-cards')"));
      await openRemote();
      await wait("document.querySelector('#panes section:not([hidden]) .remote-primary-log').innerText.includes('REMOTE_REPLY_second')");
      assert.equal(await js(`${remoteCard}.dataset.remotePrimaryId`),fixture.primary1);
      assert(!await js("document.querySelector('.remote-primary-cards').innerText.includes('LocalSameId')"));
      assert.equal(await js(`${remoteCard}.querySelectorAll('.primary-thread').length`),1);
      assert(!await js(`${remoteCard}.querySelector('.newThread,.removeThread')`));
      assert(await js("document.querySelector('#panes section:not([hidden]) .remote-primary-footer').innerText.includes('尚未启用')"));
      assert(!await js("document.querySelector('#panes section:not([hidden]) textarea')"));
      assert(!await js("document.querySelector('#panes section:not([hidden]) .remote-primary-log').innerText.includes('LOCAL_OLD_PRIVATE')"));
      assert(await js("document.querySelector('#panes section:not([hidden]) .remote-primary-log').innerText.includes('RemoteSender → RemoteFixture')"));
      async function geometry(){
        const layout=await js(`(()=>{const log=document.querySelector('#panes section:not([hidden]) .remote-primary-log'),footer=document.querySelector('#panes section:not([hidden]) .remote-primary-footer'),head=document.querySelector('.remote-primary-heading strong');return {headHeight:head.getBoundingClientRect().height,logHeight:log.clientHeight,logBottom:log.getBoundingClientRect().bottom,footerTop:footer.getBoundingClientRect().top}})()`);
        assert(layout.headHeight<=20 && layout.logHeight>100 && layout.logBottom<=layout.footerTop+1,JSON.stringify(layout));
      }
      if(process.env.UWA_REMOTE_PRIMARY_SHOTS){
        const shots=process.env.UWA_REMOTE_PRIMARY_SHOTS;
        for(const [width,height,label] of [[1360,880,"wide"],[920,600,"narrow"]]){
          w.setContentSize(width,height);
          await wait(`innerWidth===${width} && innerHeight===${height}`);
          await js("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))");
          await js("{const l=document.querySelector('#panes section:not([hidden]) .remote-primary-log');l.scrollTop=l.scrollHeight;}");
          await geometry();
          fs.writeFileSync(path.join(shots,"uwa-ssh-primary-"+label+".png"),(await c.capturePage()).toPNG());
        }
      }else await geometry();
      // Alias of same node/root keeps same registered primary and tab.
      await connect("uwa-ci-alias");await openRemote();
      await wait("document.querySelector('#panes section:not([hidden]) .remote-primary-log').innerText.includes('REMOTE_REPLY_second')");
      assert.equal(await js("document.querySelectorAll('#panes .remote-primary-view').length"),1);
      await connect("uwa-ci-2");
      await wait(`document.querySelector('#connection').title.includes(${literal(fixture.node2)})`);
      await openRemote();
      await wait("document.querySelector('#panes section:not([hidden]) .remote-primary-log').innerText.includes('暂无消息')");
      assert.equal(await js(`${remoteCard}.dataset.remotePrimaryId`),fixture.primary2);
      assert(!await js("document.querySelector('#panes section:not([hidden]) .remote-primary-log').innerText.includes('REMOTE_REPLY')"));
      // Actual Git revision changed outside the product. Read must fail, no
      // stale or other-node transcript may be presented as live.
      execFileSync("git",["-C",fixture.repo,"-c","user.name=Fixture","-c","user.email=fixture@example.invalid","commit","--allow-empty","-qm","catalog stale"]);
      await js("document.querySelector('#panes section:not([hidden]) .remote-primary-view-heading button').click()");
      await wait("document.querySelector('#panes section:not([hidden]) .remote-primary-status').innerText.includes('Git base or branch changed')");
      assert.equal(await js("document.querySelector('#panes section:not([hidden]) .remote-primary-log').innerText"),"");
      // Local history remains byte-for-byte in IndexedDB and the old local
      // profile is never displayed in the authoritative remote catalog.
      const restored=await js(`new Promise((ok,fail)=>{const q=indexedDB.open("orbit-team",1);q.onerror=()=>fail(q.error);q.onsuccess=()=>{const d=q.result,r=d.transaction("tasks").objectStore("tasks").get("old-local-task");r.onsuccess=()=>{d.close();ok(r.result)}}})`);
      assert.deepEqual(restored,old);
      assert(!await js("document.querySelector('.remote-primary-cards')?.innerText.includes('LocalSameId')"));
      console.log("PASS actual Electron authoritative SSH primary catalog/view, same-ID/path separate nodes, alias reuse, stale Git refusal, local history intact and read-only");
      finish(0);
    }catch(error){finish(1,error);}
  });
});
require("../main.cjs");

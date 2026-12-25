// Actual current Electron renderer/IPC over fixture real SSH. The public
// Windows installer is extracted only; shell clicks are intercepted.
const {app,shell}=require("electron"),fs=require("node:fs"),os=require("node:os"),path=require("node:path"),assert=require("node:assert/strict");
const root=process.env.UWA_P24_MATCHING_ROOT,variant=process.env.UWA_P24_MATCHING_VARIANT;
assert(root&&["canonical-mac-linux","windows-crlf"].includes(variant));
const profile=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-p24-matching-gui-"));app.setPath("userData",profile);
const channel=require("../remote-channel.cjs"),opened=[];
shell.openExternal=async url=>{opened.push(url);};
let done=false;
function finish(code,error){if(done)return;done=true;clearTimeout(deadline);if(error)console.error(error);channel.closeAll();fs.rmSync(profile,{recursive:true,force:true});app.exit(code);}
const deadline=setTimeout(()=>finish(1,Error("Preview24 matching GUI timeout")),90000);
app.on("browser-window-created",(_,w)=>{
 const c=w.webContents,js=s=>c.executeJavaScript(s),literal=JSON.stringify;
 const wait=async expr=>{const end=Date.now()+30000;while(!await js(expr)){if(Date.now()>end)throw Error(expr+"\n"+await js("document.body.innerText.slice(0,1800)"));await new Promise(r=>setTimeout(r,80));}};
 const buttons=".remote-server-actions button",base="https://github.com/elyar-adil/uwa/releases/download/v2.0.23-preview.24/";
 c.once("did-finish-load",async()=>{
  try{
   await js("document.querySelector('#ssh').click()");
   await wait("document.querySelector('#modal input[name=target]')&&document.querySelector('dialog').open");
   await js(`{const f=document.querySelector('#modal');f.elements.target.value="uwa-ci";f.elements.root.value=${literal(root)};f.requestSubmit()}`);
   await wait("!document.querySelector('dialog').open");
   await wait("document.querySelector('.remote-server-panel')?.dataset.serverState==='degraded'");
   await wait("document.querySelector('.remote-server-description')?.innerText.includes('已验证旧版 Server 2.0.23')");
   const desired=variant==="windows-crlf"?[["Windows x64",base+"Uwa_2.0.23_x64-setup.exe"]]:[["macOS ARM64",base+"Uwa-tauri-mac-arm64.zip"],["Linux x64",base+"Uwa_2.0.23_amd64.deb"]];
   const actual=await js(`[...document.querySelectorAll(${literal(buttons)})].map(b=>b.innerText).filter(t=>t.includes('匹配客户端 '))`);
   assert.deepEqual(actual,desired.map(a=>"匹配客户端 "+a[0]));
   assert(await js("document.querySelector('.remote-server-description').innerText.includes('不支持')"));
   assert(!await js(`[...document.querySelectorAll(${literal(buttons)})].some(b=>b.innerText.includes('安装 / 启动')||b.innerText.includes('维护升级'))`));
   for(const [label,url] of desired){
    const q=`[...document.querySelectorAll(${literal(buttons)})].find(b=>b.innerText===${literal("匹配客户端 "+label)}&&!b.disabled)`;
    await wait(`!!(${q})`);await js(`(${q}).click()`);
    const end=Date.now()+5000;while(!opened.includes(url)&&Date.now()<end)await new Promise(r=>setTimeout(r,25));
   }
   assert.deepEqual(opened,desired.map(a=>a[1]));
   console.log("PASS actual Electron exact authenticated Preview24 matching platform links only",variant);
   finish(0);
  }catch(e){finish(1,e);}
 });
});
require("../main.cjs");

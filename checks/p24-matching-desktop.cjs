// Actual current Electron renderer/IPC over fixture real SSH. The public
// Windows installer is extracted only; shell clicks are intercepted.
const {app,shell}=require("electron"),fs=require("node:fs"),path=require("node:path"),assert=require("node:assert/strict");
const root=process.env.UWA_P24_MATCHING_ROOT,variant=process.env.UWA_P24_MATCHING_VARIANT;
assert(root&&["canonical-mac-linux","windows-crlf"].includes(variant));
// Shell owns the disposable profile and removes it only after the actual
// Electron/Xvfb process group has exited. Never delete an active profile.
const profile=process.env.UWA_P24_MATCHING_PROFILE;
assert.equal(profile,path.join(path.dirname(path.dirname(root)),"p24-gui-profile"));
const profileStat=fs.lstatSync(profile);assert(profileStat.isDirectory()&&!profileStat.isSymbolicLink());
app.setPath("userData",profile);
const channel=require("../remote-channel.cjs"),opened=[];
shell.openExternal=async url=>{opened.push(url);};
let finishing=false,fixtureWindow=null;
// Deliberately keep watchdog armed through channel/window/app teardown.
// Only a real zero process exit can make the shell report a passing GUI.
// A native/event-loop hang is independently bounded by the shell timeout.
const deadline=setTimeout(()=>{console.error("Preview24 GUI assertion/teardown timeout",variant);process.exit(1);},90000);
process.once("exit",()=>clearTimeout(deadline));
function finish(code,error){
 if(finishing)return;finishing=true;if(error)console.error(error);
 try{
  channel.closeAll();
  // This is an isolated read-only test window, after assertions. Product
  // beforeunload confirmation remains unmodified for real user windows.
  if(fixtureWindow&&!fixtureWindow.isDestroyed())fixtureWindow.destroy();
  assert(!fixtureWindow||fixtureWindow.isDestroyed(),"Fixture window failed to destroy");
 }catch(e){console.error("Preview24 fixture teardown failed",e);code=1;}
 console.log("Preview24 fixture teardown requested",variant,code);
 app.exit(code);
}
app.on("browser-window-created",(_,w)=>{
 if(fixtureWindow){finish(1,Error("Unexpected additional fixture window"));return;}
 fixtureWindow=w;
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
   console.log("ASSERTIONS PASS actual Electron exact authenticated Preview24 matching platform links only",variant);
   finish(0);
  }catch(e){finish(1,e);}
 });
});
require("../main.cjs");

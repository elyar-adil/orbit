import marker from "./release-preview.json";
import { createUpdateChecker, officialLink, platformKey, parseVersion, compareVersion } from "./update-check.js";
import { invoke } from "./desktop-bridge.js";
import "./update-ui.css";

// Settings is lazy-visible, but checking is nonblocking and independent of
// application boot, workspaces and Bot conversations.
const node=(tag,parent,text="",cls="")=>{const e=document.createElement(tag);e.textContent=text;if(cls)e.className=cls;if(parent)parent.append(e);return e;};
const currentTag=marker.tag;
export function openOfficial(url,tag,platform){
  if(!officialLink(url,tag,platform))return;
  if(window.__TAURI_INTERNALS__)void invoke("open_source",{url}).catch(error=>console.error("Could not open official release",error));
  else window.open(url,"_blank","noopener,noreferrer");
}
export function installUpdateSettings(parent){
  const panel=node("section",parent,"","update-settings");panel.setAttribute("aria-label","软件更新");
  const head=node("div",panel,"","update-heading");
  node("strong",head,"软件更新");node("span",head,currentTag,"update-current");
  const row=node("label",panel,"更新通道","update-channel");
  const select=node("select",row);select.setAttribute("aria-label","更新通道");
  select.add(new Option("预览版（包括正式版）","preview"));select.add(new Option("仅正式版","stable"));
  const defaultChannel=parseVersion(currentTag)?.preview===null?"stable":"preview";
  try{select.value=localStorage.getItem("uwa.update.channel")||defaultChannel;}catch{select.value=defaultChannel;}
  if(!["preview","stable"].includes(select.value))select.value=defaultChannel;
  const status=node("div",panel,"准备检查更新…","update-status");status.setAttribute("role","status");
  const stamp=node("div",panel,"","update-stamp");
  const actions=node("div",panel,"","update-actions");
  const check=node("button",actions,"检查更新");check.type="button";check.disabled=true;check.dataset.updateCheck="";
  const download=node("button",actions,"查看官方新版");download.type="button";download.hidden=true;download.dataset.updateRelease="";
  const packageButton=node("button",actions,"下载本机安装包");packageButton.type="button";packageButton.hidden=true;packageButton.dataset.updatePackage="";
  const checksum=node("button",actions,"SHA-256 校验");checksum.type="button";checksum.hidden=true;
  const settings=document.querySelector("#settings");
  let controller=null,platform=null,currentState=null;
  function render(s){
    currentState=s;select.value=s.channel;
    const c=s.candidate,available=c&&parseVersion(c.tag)&&compareVersion(parseVersion(c.tag),parseVersion(currentTag))>0&&!!c.assetUrl;
    const text={
      idle:"等待检查",checking:"正在检查 GitHub 发布…",available:"发现新版 "+(c?.tag||""),
      current:"当前版本已不低于最新完整发布 "+(c?.tag||""),unpublished:"此通道暂无完整公开发布",
      unsupported:"当前系统或架构暂无匹配官方包",error:s.error||"暂时无法检查更新"
    }[s.state]||"暂时无法检查更新";
    status.textContent=text;
    status.dataset.updateState=s.state;
    stamp.textContent=(s.lastChecked?"上次成功检查："+new Date(s.lastChecked).toLocaleString():"")+
      (available?" · "+c.assetName:"")+(s.rateLimited&&s.nextAt?" · 可重试："+new Date(s.nextAt).toLocaleTimeString():"");
    check.disabled=s.state==="checking";
    download.hidden=!available;packageButton.hidden=!available;checksum.hidden=!available;
    if(settings){settings.classList.toggle("update-available",!!available);settings.title=available?"设置 · 有可用更新":"设置";}
  }
  check.onclick=()=>{if(controller)void controller.check(true);};
  select.onchange=()=>{
    if(controller){controller.setChannel(select.value);void controller.check(true);}
    else{try{localStorage.setItem("uwa.update.channel",select.value);}catch{}}
  };
  download.onclick=()=>{const c=currentState?.candidate;if(c?.releaseUrl)openOfficial(c.releaseUrl,c.tag,platform);};
  packageButton.onclick=()=>{const c=currentState?.candidate;if(c?.assetUrl)openOfficial(c.assetUrl,c.tag,platform);};
  checksum.onclick=()=>{const c=currentState?.candidate;if(c?.checksumUrl)openOfficial(c.checksumUrl,c.tag,platform);};
  // No permission prompts, no credentials, no automatic downloads. Initial
  // setup is deferred until after renderer boot, avoiding startup network IO.
  setTimeout(async()=>{
    try{
      platform=platformKey(await window.uwa.desktopInfo?.());
      controller=createUpdateChecker({currentTag,platform,storage:localStorage,fetcher:(...args)=>window.fetch(...args),now:()=>Date.now(),onChange:render});
      render(controller.state);void controller.check(false);
      setInterval(()=>void controller.check(false),30*60*1000);
      document.addEventListener("visibilitychange",()=>{if(!document.hidden)void controller.check(false);});
    }catch(error){status.textContent="无法读取应用更新信息";status.dataset.updateState="error";console.error(error);}
  },900);
}

import {confirmOwner} from "./confirm-owner.js";
const labels={tasks:"执行任务",queues:"消息队列",messages:"Bot 来信",delegations:"委派",workers:"远端工人任务",peerOutbound:"跨节点发信",peerInbound:"跨节点收件",credentials:"任务凭据",waiters:"等待回执",finalEvents:"未完成日志"};
const el=(parent,tag,text="",cls="")=>{const e=document.createElement(tag);e.textContent=text;if(cls)e.className=cls;parent.append(e);return e;};
const button=(p,label,fn)=>{const b=el(p,"button",label);b.type="button";b.onclick=fn;return b;};
const uuid=s=>typeof s==="string"&&/^[a-f0-9-]{36}$/.test(s);
const rejected=e=>/^(?:Error invoking remote method 'request': Error: )?REMOTE_REJECTED:/.test(String(e.message||e));

// The operation affects an entire pinned node, not merely the open repo.
// Exact durable intent survives the window, a lost acknowledgement and reload.
export async function openMaintenanceUI({identity,invoke,isCurrent,onChanged}){
  const existing=document.querySelector(".maintenance-dialog");if(existing){existing.focus();return;}
  const d=el(document.body,"dialog","","maintenance-dialog peer-routes-dialog");
  d.setAttribute("aria-label","Server 维护准入");
  const head=el(d,"header","","peer-route-head");
  el(head,"h3","维护准入");button(head,"关闭",()=>d.close());
  el(d,"div","影响整个 SSH 节点 · 仅限制新准入，不停止任务、不升级、不替换运行时。","peer-route-hint");
  const details=el(d,"div","","peer-route-scope");
  details.textContent="节点 "+identity.nodeId+"\n运行时 "+identity.runtime+"\n指纹 "+identity.fingerprint;
  const status=el(d,"div","","maintenance-status");status.setAttribute("role","status");
  const body=el(d,"div","","peer-route-body");
  const controls=el(d,"div","","peer-route-actions");
  const error=el(d,"div","","peer-route-status");error.setAttribute("role","alert");
  let active=true,busy=false,report=null,storageKey=null,intents={},storageOK=false;
  d.addEventListener("close",()=>{active=false;d.remove();});
  const live=()=>active&&isCurrent();
  const guard=()=>{if(!live())throw Error("工作区或 Server 身份已变化，请重新打开");};
  const readStore=()=>{
    try{
      if(!storageKey)throw Error("未验证维护记录身份");
      const v=JSON.parse(localStorage.getItem(storageKey)||"{}");
      if(!v||typeof v!=="object"||Array.isArray(v)||
        (v.seal&&(!/^maintenance\.[a-f0-9-]{36}$/.test(v.seal.key||"")||
          (v.seal.expectedLastEpoch!==null&&!uuid(v.seal.expectedLastEpoch))))||
        (v.release&&!uuid(v.release.id)))throw Error("记录格式无效");
      intents=v;storageOK=true;
    }catch(e){storageOK=false;throw Error("无法读取待核对维护请求；未提交任何新请求");}
  };
  const save=v=>{
    if(!storageKey||!storageOK)throw Error("持久维护请求记录尚未验证；未提交任何新请求");
    try{localStorage.setItem(storageKey,JSON.stringify(v));intents=v;}
    catch{storageOK=false;throw Error("无法保存维护请求；未提交任何新请求");}
  };
  const sameIntent=(name,a,b)=>!!a&&!!b&&(name==="seal"?a.key===b.key&&a.expectedLastEpoch===b.expectedLastEpoch:a.id===b.id);
  const put=(name,value)=>{
    // A closed dialog may still have an in-flight IPC reply while a new
    // dialog opens. Never overwrite a newer durable request in the store.
    readStore();
    if(intents[name])throw Error("另一个维护请求尚未核对，请重新打开");
    save({...intents,[name]:value});
  };
  const clear=(name,expected)=>{
    readStore();
    if(!sameIntent(name,intents[name],expected))return;
    const v={...intents};delete v[name];save(v);
  };
  const request=(op,data={})=>invoke(op,{expectedFingerprint:identity.fingerprint,expectedRuntime:identity.runtime,...data});
  const refresh=async()=>{
    guard();
    const r=await request("remoteMaintenanceStatus");guard();
    if(r.nodeId!==identity.nodeId||r.runtime!==identity.runtime)throw Error("维护状态身份不匹配");
    report=r;
  };
  const run=async fn=>{
    if(busy||!active)return;busy=true;error.textContent="";render();
    try{guard();await fn();guard();}
    catch(e){if(active)error.textContent=String(e.message||e);}
    finally{busy=false;if(active)render();}
  };
  const seal=async()=>{
    if(!report||!storageOK)return;
    const prior=intents.seal;
    if(!prior&&(report.admissionSealed||Object.values(report.blockers).some(Boolean)))return;
    const last=prior?prior.expectedLastEpoch:report.lastEpochId;
    if(!await confirmOwner((prior?"核对此前同一封锁请求？":"封锁此节点的新准入？")+
      "\n节点："+identity.nodeId+"\n运行时："+identity.runtime+"\n此前维护代次："+(last||"无")+
      "\n影响整台节点；有未完成任务会拒绝。不会停止任务、升级或替换运行时。"))return;
    guard();
    readStore();
    if(prior&&intents.seal&&!sameIntent("seal",prior,intents.seal))throw Error("封锁请求已变化，请重新核对");
    if(!prior)put("seal",{key:"maintenance."+crypto.randomUUID(),expectedLastEpoch:last});
    const saved=prior||intents.seal;
    try{await request("remoteMaintenanceSeal",{...saved,authorized:true});clear("seal",saved);}
    catch(e){
      // A fresh definite rejection or the authoritative stale-observation
      // rejection (after the exact key lookup) means no admitted intent.
      if((!prior&&rejected(e))||(rejected(e)&&String(e.message||e).includes("Maintenance epoch changed; refresh before explicit seal")))clear("seal",saved);
      try{await refresh();onChanged();}catch{}
      throw e;
    }
    await refresh();onChanged();
  };
  const release=async()=>{
    if(!report||!storageOK)return;
    const prior=intents.release,id=prior?.id||report.epoch?.id;
    if(!uuid(id)||(!prior&&!report.admissionSealed))return;
    if(!await confirmOwner((prior?"核对此前同一解除请求？":"解除此维护封锁？")+
      "\n节点："+identity.nodeId+"\n运行时："+identity.runtime+"\n维护代次："+id+
      "\n仅解除此精确代次，不停止任务、不升级或替换运行时。"))return;
    guard();
    readStore();
    if(prior&&intents.release&&!sameIntent("release",prior,intents.release))throw Error("解除请求已变化，请重新核对");
    if(!prior)put("release",{id});
    const saved=prior||intents.release;
    try{await request("remoteMaintenanceRelease",{id,authorized:true});clear("release",saved);}
    catch(e){
      if(!prior&&rejected(e))clear("release",saved);
      try{await refresh();onChanged();}catch{}
      throw e;
    }
    await refresh();onChanged();
  };
  function render(){
    body.replaceChildren();controls.replaceChildren();
    const refreshButton=button(controls,"核对状态",()=>void run(async()=>{await refresh();onChanged();}));refreshButton.disabled=busy;
    if(!report){status.textContent=busy?"正在核对当前节点…":"维护状态未确认";return;}
    status.dataset.sealed=String(report.admissionSealed);
    status.textContent=report.admissionSealed?"新准入已封锁":"新准入开放";
    if(report.admissionSealed)el(body,"div","当前维护代次："+report.epoch?.id,"maintenance-epoch peer-route-hint");
    else el(body,"div","最近维护代次："+(report.lastEpochId||"无"),"maintenance-epoch peer-route-hint");
    const rows=Object.entries(report.blockers).filter(([,count])=>count!==0);
    if(rows.length){
      el(body,"h4","需先处理的未完成记录");
      const list=el(body,"div","","maintenance-blockers");
      for(const [kind,count] of rows){const r=el(list,"div","","maintenance-blocker");r.dataset.kind=kind;el(r,"span",labels[kind]||kind);el(r,"strong",String(count));}
      el(body,"div","请在原会话处理或核对未确认记录，再刷新。不会自动停止、撤回或删除。","peer-route-hint");
    }else el(body,"div","没有检测到未完成的准入记录。","peer-route-hint");
    if(intents.seal||intents.release)el(body,"div","有未核对的维护请求；只重试同一代次/请求，不生成新的动作。","peer-route-hint");
    const lock=button(controls,intents.seal?"核对同一封锁请求":"封锁新准入",()=>void run(seal));lock.className="primary";
    lock.disabled=busy||!storageOK||(!intents.seal&&(report.admissionSealed||rows.length>0));
    if(!storageOK)el(body,"div","无法核对持久维护请求，封锁及解除操作已禁用。","peer-route-status");
    const unlock=button(controls,intents.release?"核对同一解除请求":"解除封锁",()=>void run(release));
    unlock.disabled=busy||!storageOK||(!intents.release&&!report.admissionSealed);
  }
  d.showModal();render();
  await run(async()=>{
    const bytes=new TextEncoder().encode(JSON.stringify([identity.nodeId,identity.fingerprint,identity.runtime]));
    storageKey="uwa:maintenance:"+Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),n=>n.toString(16).padStart(2,"0")).join("");
    readStore();await refresh();
  });
}

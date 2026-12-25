// The explicit SSH opener may prepare a matching runtime once. It never
// upgrades a mismatched runtime or starts an already-pinned server via legacy
// SSH. A version mismatch may be inspected read-only using the already pinned
// key, without enabling application fallback, sealing, or replacing files.
export const endpointKey=p=>JSON.stringify([p.target,String(p.port||"")]);
const exact=(a,b,fields)=>fields.every(k=>a?.[k]===b?.[k]);
export function serverSnapshotFor(p){
  return {target:p.target,port:p.port,root:p.root,binding:p.binding?{...p.binding}:null,serverRequired:!!p.serverRequired};
}
const installs=new Map();
export const serverInstallInFlight=p=>installs.has(endpointKey(p));
export async function prepareServerOnConnect(observed,{request,stage,wait,assertActive}){
  const snapshot=serverSnapshotFor(observed);
  stage("检测 Uwa Server","核对已安装版本、服务状态与本地信任");
  let status=await wait(request(snapshot,"remoteServerStatus"),45000,false);
  assertActive();
  if(status.state==="degraded"&&status.required&&status.pin&&snapshot.binding?.nodeId&&
      /runtime|integrity|version/i.test(String(status.error||""))){
    stage("检查旧 Server 版本","只读核验固定身份、旧运行时与升级阻塞；不会暂停任务或更换文件");
    let inspection;
    try{inspection=await wait(request({...snapshot,serverRequired:true},"remoteServerUpgradeStatus"),80000,false);}
    catch{assertActive();}
    assertActive();
    if(inspection){
      const explanation=inspection.authenticated?
        "已验证旧版 Uwa Server "+inspection.version+"。"+
        (inspection.reason==="active-or-unconfirmed-work"?"存在运行中、待处理或未确认的任务；":
          inspection.reason==="inactive-stage-awaiting-process-barrier"?"已有未启用的候选版本；":
          inspection.reason==="inactive-stage-unconfirmed"?"候选版本需核对；":"")+
        "尚不能证明整个节点可安全升级。未暂停、安装或切换 Server。":
        "旧运行时尚未通过独立身份与已知版本验证；未升级。";
      status={...status,upgradeObservation:inspection,error:String(status.error||"")+"\n"+explanation};
    }
  }
  // Only the known unpaired, missing/matching path may install/start.
  // Errors, unknown versions, and any previously configured trust fail closed.
  if(status.state!=="setup"||status.required||status.error||observed.serverRequired)
    return {observed,status,prompt:false,installed:false};
  const key=endpointKey(snapshot);
  if(installs.has(key))throw Error("该 SSH 主机上一次安装仍未确认，请等待后重新连接；未提交重复安装。");
  stage("准备 Uwa Server","正在自动安装或复用匹配的私有 runtime，并启动驻留服务");
  let work;
  work=Promise.resolve().then(()=>request(snapshot,"remoteServerInstall",{authorized:true})).finally(()=>{
    if(installs.get(key)===work)installs.delete(key);
  });
  installs.set(key,work);
  const installed=await wait(work,80000,true);assertActive();
  if(!installed?.nodeId)throw Error("Server 安装未返回已确认节点，请重新连接核对");
  stage("核对远端节点","重新读取规范工作区与 Git 基线");
  const again=await wait(request({...observed,binding:snapshot.binding},"info"),45000,false);assertActive();
  const next={...observed,...again};
  if(next.binding?.nodeId!==installed.nodeId||next.root!==observed.root||
     (observed.binding&&!exact(next.binding,observed.binding,["nodeId","root","repoRoot","base","branch"]))||
     (!observed.binding&&!exact(next,observed,["head","branch","repository"])))
    throw Error("Server 已准备，但工作区或节点在重新连接时变化；请核对后重新连接。");
  stage("核对 Server 身份","确认版本，等待首次独立加密指纹验证");
  const checked=await wait(request(serverSnapshotFor(next),"remoteServerStatus"),45000,false);assertActive();
  return {observed:next,status:checked,prompt:checked.state==="setup"&&!checked.required&&!checked.error,installed:!!installed.installed};
}

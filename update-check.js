// Public official GitHub Releases only. No download/install/execute or SSH
// runtime management. Keep parsing, selection and throttling testable.
export const OFFICIAL="https://github.com/elyar-adil/uwa/releases";
const API="https://api.github.com/repos/elyar-adil/uwa/releases";
const SIX_HOURS=6*60*60*1000, MINUTE=60000, MANUAL_GAP=30000;
export function parseVersion(tag){
  const m=/^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-preview\.([1-9]\d*))?$/.exec(tag||"");
  if(!m)return null;
  const parts=m.slice(1,4).map(Number),preview=m[4]===undefined?null:Number(m[4]);
  if(parts.some(x=>!Number.isSafeInteger(x))||(preview!==null&&!Number.isSafeInteger(preview)))return null;
  return {tag,base:parts.join("."),parts,preview};
}
export function compareVersion(a,b){
  for(let i=0;i<3;i++)if(a.parts[i]!==b.parts[i])return a.parts[i]>b.parts[i]?1:-1;
  if(a.preview===b.preview)return 0;
  if(a.preview===null)return 1;
  if(b.preview===null)return -1;
  return a.preview>b.preview?1:-1;
}
export function platformKey(value){
  const platform=({darwin:"mac",macos:"mac",win32:"win",windows:"win",linux:"linux"})[value?.platform];
  const arch=({arm64:"arm64",aarch64:"arm64",x64:"x64",x86_64:"x64"})[value?.arch];
  return platform&&arch?platform+"-"+arch:null;
}
function names(version){
  return {"mac-arm64":"Uwa-tauri-mac-arm64.zip","win-x64":`Uwa_${version.base}_x64-setup.exe`,"linux-x64":`Uwa_${version.base}_amd64.deb`,checksum:"SHA256SUMS.txt"};
}
export function supportedPlatform(key){return ["mac-arm64","win-x64","linux-x64"].includes(key);}
const releaseURL=v=>OFFICIAL+"/tag/"+v.tag;
const assetURL=(v,name)=>OFFICIAL+"/download/"+v.tag+"/"+name;
export function officialLink(url,tag,platform){
  const version=parseVersion(tag);
  if(!version)return false;
  const expected=names(version);
  return url===releaseURL(version)||url===assetURL(version,expected.checksum)||
    (supportedPlatform(platform)&&url===assetURL(version,expected[platform]));
}
function releaseCandidate(release,channel,platform){
  const v=parseVersion(release?.tag_name);
  if(!v||release.draft!==false||release.prerelease!==(v.preview!==null)||
     (channel==="stable"&&v.preview!==null)||release.html_url!==releaseURL(v)||!Array.isArray(release.assets))return null;
  const files=names(v);
  if(!Object.values(files).every(name=>{
    const matches=release.assets.filter(a=>a?.name===name);
    return matches.length===1&&matches[0].state==="uploaded"&&Number.isSafeInteger(matches[0].size)&&matches[0].size>0&&matches[0].browser_download_url===assetURL(v,name);
  }))return null;
  return {version:v,tag:v.tag,releaseUrl:releaseURL(v),
    assetName:supportedPlatform(platform)?files[platform]:null,
    assetUrl:supportedPlatform(platform)?assetURL(v,files[platform]):null,
    checksumUrl:assetURL(v,files.checksum)};
}
export function selectRelease(releases,channel,currentTag,platform){
  const current=parseVersion(currentTag);
  if(!current||!["preview","stable"].includes(channel))throw Error("无法核对当前发布身份");
  const candidates=(Array.isArray(releases)?releases:[releases]).map(r=>releaseCandidate(r,channel,platform)).filter(Boolean)
    .sort((a,b)=>compareVersion(b.version,a.version));
  const latest=candidates[0];
  if(!latest)return {state:"unpublished",candidate:null};
  if(!supportedPlatform(platform))return {state:"unsupported",candidate:{...latest,assetUrl:null}};
  return {state:compareVersion(latest.version,current)>0?"available":"current",candidate:latest};
}
function header(response,name){return response.headers?.get?.(name)||"";}
function retryDelay(response,now){
  const retry=header(response,"Retry-After"),reset=Number(header(response,"X-RateLimit-Reset"));
  const parsed=/^\d+$/.test(retry)?now+Number(retry)*1000:Date.parse(retry);
  return Math.max(15*MINUTE,Number.isFinite(parsed)?parsed-now:0,Number.isFinite(reset)&&reset>0?reset*1000-now:0);
}
export async function fetchReleases(channel,{fetcher=globalThis.fetch,now=Date.now,timeout=10000}={}){
  if(!["preview","stable"].includes(channel))throw Error("未知更新通道");
  const url=channel==="stable"?API+"/latest":API+"?per_page=30";
  const abort=new AbortController();let timer;
  try{
    const response=await Promise.race([fetcher(url,{signal:abort.signal,redirect:"error",credentials:"omit",referrerPolicy:"no-referrer",cache:"no-store",headers:{Accept:"application/vnd.github+json"}}),
      new Promise((_,reject)=>{timer=setTimeout(()=>{abort.abort();reject(Error("GitHub 更新检查超时"));},timeout);})]);
    if(response.url&&response.url!==url)throw Error("GitHub 更新来源不匹配");
    if(channel==="stable"&&response.status===404)return [];
    if(response.status===403||response.status===429)throw Object.assign(Error("GitHub 限流，稍后再检查"),{retryAfter:retryDelay(response,now()),rateLimited:true});
    if(!response.ok)throw Error("GitHub 更新检查失败（HTTP "+response.status+"）");
    const length=Number(header(response,"Content-Length"));
    if(length>2*1024*1024)throw Error("更新元数据过大");
    let text;
    if(response.body?.getReader){
      const reader=response.body.getReader(),decoder=new TextDecoder();let total=0;const parts=[];
      // Bound total metadata and deadline, including a stalled response body.
      const consume=async()=>{
        for(;;){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>2*1024*1024){await reader.cancel();throw Error("更新元数据过大");}parts.push(decoder.decode(value,{stream:true}));}
        parts.push(decoder.decode());return parts.join("");
      };
      text=await Promise.race([consume(),new Promise((_,reject)=>{if(abort.signal.aborted)reject(Error("GitHub 更新检查超时"));else abort.signal.addEventListener("abort",()=>reject(Error("GitHub 更新检查超时")),{once:true});})]);
    }else text=await Promise.race([response.text(),new Promise((_,reject)=>{if(abort.signal.aborted)reject(Error("GitHub 更新检查超时"));else abort.signal.addEventListener("abort",()=>reject(Error("GitHub 更新检查超时")),{once:true});})]);
    if(text.length>2*1024*1024)throw Error("更新元数据过大");
    const payload=JSON.parse(text);
    if(channel==="preview"&&!Array.isArray(payload)||channel==="stable"&&(!payload||Array.isArray(payload)||typeof payload!=="object"))throw Error("GitHub 更新元数据格式错误");
    return payload;
  }finally{clearTimeout(timer);}
}
const validChannel=s=>s==="stable"||s==="preview";
const safeNumber=x=>Number.isSafeInteger(x)&&x>=0?x:0;
function safeCandidate(c,currentTag,platform,channel){
  const version=parseVersion(c?.tag);
  if(!version||channel==="stable"&&version.preview!==null)return null;
  const expected=names(version);
  if(c.releaseUrl!==releaseURL(version)||c.checksumUrl!==assetURL(version,expected.checksum))return null;
  if(supportedPlatform(platform)&&(c.assetName!==expected[platform]||c.assetUrl!==assetURL(version,expected[platform])))return null;
  return {version,tag:version.tag,releaseUrl:releaseURL(version),checksumUrl:assetURL(version,expected.checksum),
    assetName:supportedPlatform(platform)?expected[platform]:null,assetUrl:supportedPlatform(platform)?assetURL(version,expected[platform]):null};
}
export function createUpdateChecker({currentTag,platform,storage,fetcher=globalThis.fetch,now=Date.now,onChange=()=>{}}){
  const current=parseVersion(currentTag);
  if(!current)throw Error("当前发布身份无效");
  const key="uwa.update.channel",rateKey="uwa.update.rateLimitUntil";
  const read=k=>{try{return storage.getItem(k);}catch{return null;}};
  const write=(k,v)=>{try{storage.setItem(k,v);}catch{}};
  let channel=validChannel(read(key))?read(key):(current.preview===null?"stable":"preview");
  let state,inFlight=null;
  const cacheKey=c=>"uwa.update.check.v1."+c;
  const blank=()=>({state:"idle",candidate:null,lastChecked:0,lastAttempt:0,nextAt:0,failures:0,rateLimited:false});
  function load(){
    state=blank();
    try{
      const c=JSON.parse(read(cacheKey(channel))||"null");
      if(c?.currentTag!==currentTag||c.platform!==platform)return;
      const candidate=safeCandidate(c.candidate,currentTag,platform,channel);
      state={...state,lastChecked:safeNumber(c.lastChecked),lastAttempt:safeNumber(c.lastAttempt),nextAt:safeNumber(c.nextAt),failures:safeNumber(c.failures),rateLimited:c.rateLimited===true,...(typeof c.error==="string"?{error:c.error.slice(0,200)}:{}),
        ...(candidate?{candidate,state:c.state==="error"?"error":!supportedPlatform(platform)?"unsupported":compareVersion(candidate.version,current)>0?"available":"current"}:
          [ "unpublished","error" ].includes(c.state)?{state:c.state}:{})};
    }catch{}
  }
  function emit(){onChange({...state,channel,currentTag,platform});}
  function persist(){write(cacheKey(channel),JSON.stringify({...state,currentTag,platform}));}
  load();
  function setChannel(next){
    if(!validChannel(next)||channel===next)return;
    channel=next;write(key,channel);load();emit();
    if(inFlight)void inFlight.finally(()=>{if(channel===next)void check(true);});
  }
  async function check(manual=false){
    if(inFlight)return inFlight; // one request across channels; no thundering herd
    const t=now(),startedChannel=channel;
    const rateUntil=safeNumber(Number(read(rateKey)));
    if(t<rateUntil){state={...state,state:"error",error:"GitHub 限流，稍后再检查",rateLimited:true,nextAt:rateUntil};emit();return {...state,channel};}
    if((!manual&&t<state.nextAt)||(manual&&t-state.lastAttempt<MANUAL_GAP)||(state.rateLimited&&t<state.nextAt)){emit();return {...state,channel};}
    if(!supportedPlatform(platform)){state={...blank(),state:"unsupported"};emit();return {...state,channel};}
    state={...state,state:"checking",lastAttempt:t};emit();
    const started={...state};
    inFlight=(async()=>{
      let final;
      try{
        const payload=await fetchReleases(startedChannel,{fetcher,now});
        final={...selectRelease(payload,startedChannel,currentTag,platform),lastChecked:now(),lastAttempt:t,nextAt:now()+SIX_HOURS,failures:0,rateLimited:false};
      }catch(error){
        const failures=Math.min(started.failures+1,8),backoff=error.retryAfter||Math.min(SIX_HOURS,15*MINUTE*2**(failures-1));
        final={...started,state:"error",error:String(error.message||error),lastAttempt:t,nextAt:now()+backoff,failures,rateLimited:!!error.rateLimited};
        if(error.rateLimited)write(rateKey,String(final.nextAt));
      }
      if(channel===startedChannel){state=final;persist();emit();}
      else write(cacheKey(startedChannel),JSON.stringify({...final,currentTag,platform}));
      return final;
    })().finally(()=>{inFlight=null;});
    return inFlight;
  }
  return {get state(){return {...state,channel,currentTag,platform};},setChannel,check};
}

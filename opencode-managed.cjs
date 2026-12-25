"use strict";
// Isolated experimental OpenCode V2 transport. Not wired into the daemon,
// renderer, or SSH; only a future trusted local process owner may construct it.
// Protocol reference: https://opencode.ai/docs/openapi.json (V2 HttpApi).
const { createHash } = require("node:crypto");
const http = require("node:http");

const VERSION = "2.6.7";
const MAX_BYTES = 2 * 1024 * 1024;
const digest = value => createHash("sha256").update(value).digest("hex");
const valid = (v, re) => typeof v === "string" && re.test(v);
const unknown = reason => ({ state: "unknown", reason, fallback: false });
const requireValue = (condition, message) => { if (!condition) throw Error(message); };

function createManagedOpenCode(owner, journal) {
  // Trusted owner-only inputs: port from the adapter-owned local process,
  // launch generation, random Basic credentials and an ownership assertion
  // which must verify that the SAME process is still alive. No input URL,
  // redirect, proxy, arbitrary host, renderer hint, or model credential.
  requireValue(owner && Number.isInteger(owner.port) && owner.port > 0 && owner.port <= 65535 &&
    Number.isInteger(owner.pid) && owner.pid > 0 &&
    valid(owner.generation, /^[A-Za-z0-9_-]{16,160}$/) &&
    valid(owner.accountScope, /^[A-Za-z0-9_-]{16,200}$/) &&
    valid(owner.username, /^[A-Za-z0-9_-]{1,100}$/) &&
    valid(owner.password, /^[A-Za-z0-9_-]{32,200}$/) &&
    typeof owner.assertOwned === "function" && typeof owner.cliVersion === "string",
  "Trusted OpenCode process owner required");
  requireValue(journal && typeof journal.reserve === "function" && typeof journal.get === "function",
    "Durable immutable request journal required");
  const pin = Object.freeze({...owner});
  const origin = "http://127.0.0.1:" + pin.port;
  const auth = "Basic " + Buffer.from(pin.username + ":" + pin.password).toString("base64");
  const assertOwned = async () => requireValue(await pin.assertOwned(pin.generation, pin.pid, pin.port) === true, "Process ownership uncertain");
  async function call(method, route, body, authenticated = true, sse = false) {
    await assertOwned();
    // Fixed IPv4 loopback socket; no global fetch dispatcher, proxy, URL
    // input, pooled connection or redirect forwarding of credentials.
    const serialized=body===undefined?undefined:Buffer.from(JSON.stringify(body));
    const res=await new Promise((resolve,reject)=>{
      const req=http.request({hostname:"127.0.0.1",port:pin.port,path:route,method,agent:false,
        signal:AbortSignal.timeout(3000),headers:{
          ...(authenticated?{authorization:auth}:{}),accept:sse?"text/event-stream":"application/json",
          ...(serialized?{"content-type":"application/json","content-length":serialized.length}:{})
        }},resolve);
      req.once("error",reject);
      req.end(serialized);
    });
    if(res.statusCode!==200){
      res.destroy();await assertOwned();return {status:res.statusCode};
    }
    const contentType=res.headers["content-type"]||"";
    const chunks=[];let size=0;
    try{
      requireValue(contentType.split(";")[0].trim().toLowerCase()===(sse?"text/event-stream":"application/json"),"Unexpected response type");
      for await(const chunk of res){
        size+=chunk.byteLength;requireValue(size<=MAX_BYTES,"Response too large");chunks.push(Buffer.from(chunk));
      }
      requireValue(res.complete,"Incomplete response");
    }finally{res.destroy();}
    await assertOwned();
    const str=new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(chunks));
    return {status:200,value:sse?str:JSON.parse(str)};
  }
  function scopeValue(scope) {
    requireValue(scope && valid(scope.sessionID,/^ses[A-Za-z0-9_-]{1,157}$/) &&
      valid(scope.projectID,/^[A-Za-z0-9_-]{1,200}$/) &&
      scope.accountScope===pin.accountScope &&
      typeof scope.root==="string" && scope.root.length<=4096 && require("node:path").isAbsolute(scope.root) &&
      typeof scope.providerID==="string" && scope.providerID.length>0 && scope.providerID.length<=160 &&
      typeof scope.modelID==="string" && scope.modelID.length>0 && scope.modelID.length<=200 &&
      (scope.variant===undefined || typeof scope.variant==="string"),"Invalid trusted session scope");
    // accountScope is an owner-managed configuration namespace, NOT a
    // remotely reported provider account identity; real integration must
    // pin credential/config ownership and prohibit external writers. The
    // account namespace comes from the owner, not from request parameters.
    return {sessionID:scope.sessionID,projectID:scope.projectID,accountScope:scope.accountScope,
      root:scope.root,providerID:scope.providerID,modelID:scope.modelID,variant:scope.variant??null};
  }
  const sessionPath = scope => "/api/session/"+encodeURIComponent(scope.sessionID);
  async function verify(scope) {
    await assertOwned();
    if(pin.cliVersion !== VERSION) {
      // Only a positively identified old release, before side effects, is
      // eligible for the caller's explicit queue-only path. Future versions
      // are unsupported but not silently accepted as equivalent.
      const old=/^1\.\d+\.\d+$/.test(pin.cliVersion);
      return {state:old?"unsupported":"unknown",fallback:false,queueOnly:old,reason:"Unvalidated OpenCode version"};
    }
    const info=await call("GET","/api/info");
    requireValue(info.status===200 && info.value?.version===VERSION && info.value.pid===pin.pid &&
      Array.isArray(info.value.urls) && info.value.urls.includes(origin), "Server identity/version mismatch");
    const base=sessionPath(scope);
    const unauth=await call("GET",base,undefined,false);
    requireValue(unauth.status===401,"Protected session endpoint failed authentication challenge");
    const session=await call("GET",base);
    const s=session.value?.data;
    requireValue(session.status===200 && s?.id===scope.sessionID && s.projectID===scope.projectID &&
      s.location?.directory===scope.root && s.model?.providerID===scope.providerID && s.model?.id===scope.modelID &&
      (s.model?.variant??null)===scope.variant,"Session scope mismatch");
    const inbox=await call("GET",base+"/inbox");
    requireValue(inbox.status===200 && Array.isArray(inbox.value?.data),"Inbox capability absent");
    await finiteReplay(scope,-1);
    return {state:"verified",fallback:false};
  }
  const binding = scope => JSON.stringify([origin,pin.cliVersion,pin.generation,pin.pid,scope]);
  function intent(scope,key,text,delivery) {
    requireValue(valid(key,/^[A-Za-z0-9_.:-]{1,160}$/) && typeof text==="string" &&
      !!text.trim() && text.length<=100000 && ["steer","queue"].includes(delivery),"Invalid message intent");
    const scopeJSON=binding(scope);
    const id="msg_"+digest("uwa-opencode:"+scopeJSON+":"+key);
    const fingerprint=digest(JSON.stringify([scopeJSON,key,text,delivery]));
    return {key,scopeJSON,id,fingerprint,text,delivery};
  }
  function same(a,b) {
    return a && b && ["key","scopeJSON","id","fingerprint","text","delivery"].every(k=>a[k]===b[k]);
  }
  const metadata = record => ({uwaRequestFingerprint:record.fingerprint});
  const payloadMatches=(payload,record)=>payload?.text===record.text &&
    payload?.metadata?.uwaRequestFingerprint===record.fingerprint &&
    ["files","agents","skills"].every(k=>payload[k]===undefined || (Array.isArray(payload[k]) && payload[k].length===0));
  const matching = (item,record,scope,inbox) =>
    item?.id===record.id && item.type==="user" &&
    (inbox ? item.sessionID===scope.sessionID && item.delivery===record.delivery &&
      payloadMatches(item.payload,record) : payloadMatches(item,record));
  async function reconcile(scope,record) {
    const base=sessionPath(scope);
    const i=await call("GET",base+"/inbox");
    requireValue(i.status===200 && Array.isArray(i.value?.data),"Inbox unavailable");
    const found=i.value.data.filter(x=>x.id===record.id);
    requireValue(found.length<=1 && (!found.length || matching(found[0],record,scope,true)),"Inbox identity conflict");
    const m=await call("GET",base+"/message/"+encodeURIComponent(record.id));
    requireValue(m.status===404 || (m.status===200 && matching(m.value?.data,record,scope,false)),"Message identity or capability conflict");
    const log=await finiteReplay(scope,-1);
    let status=null;
    for(const e of log.events) {
      if(e.data.inboxID!==record.id)continue;
      if(e.type==="session.inbox.enqueued"){
        // The durable item is Session.Inbox.Item (no id/sessionID);
        // those are carried by the validated event envelope.
        requireValue(!status && e.data.item?.type==="user" && e.data.item.delivery===record.delivery &&
          payloadMatches(e.data.item.payload,record),"Enqueue log identity conflict");
        status="admitted";
      }else if(e.type==="session.inbox.delivered"||e.type==="session.inbox.cancelled"){
        requireValue(status==="admitted","Inbox log transition conflict");
        status=e.type.endsWith(".delivered")?"delivered":"cancelled";
      }else if(e.type==="session.inbox.delivery.changed"){
        throw Error("Unexpected external delivery mutation");
      }
    }
    if(status==="cancelled"){
      requireValue(!found.length && m.status===404,"Cancellation conflicts with provider views");
      return {state:"terminal",outcome:"cancelled",id:record.id,fallback:false};
    }
    if(m.status===200 || status==="delivered")return {state:"delivered",id:record.id,fallback:false};
    if(found.length || status==="admitted")return {state:"admitted",id:record.id,fallback:false};
    return unknown("Admission not confirmed; absence does not authorize resend");
  }
  async function submit(rawScope,key,text,delivery) {
    try {
      const scope=scopeValue(rawScope), record=intent(scope,key,text,delivery);
      const prior=await journal.get(key);
      if(prior)requireValue(same(prior,record),"Request key conflict");
      const capability=await verify(scope);
      if(capability.state!=="verified")return prior?unknown("Previous request admission uncertain"):capability;
      // Atomic durable insertion is the single submission permit. Once
      // reserved, even a crash BEFORE the POST cannot justify a second POST.
      // Journal implementation must commit before returning created:true.
      const saved=await journal.reserve(Object.freeze(record));
      requireValue(typeof saved?.created==="boolean" && same(saved.record,record),"Request journal conflict");
      if(prior || !saved.created)return await reconcile(scope,record);
      requireValue((await verify(scope)).state==="verified","Capability changed after reservation");
      // A single from-journal POST. If ACK is lost, only read reconciliation
      // now; retry by calling submit with the same immutable key and scope.
      try {
        const p=await call("POST",sessionPath(scope)+"/prompt",
          {id:record.id,text,metadata:metadata(record),delivery,resume:true});
        if(p.status===200 && matching(p.value?.data,record,scope,true))
          return {state:"admitted",id:record.id,fallback:false};
      } catch { /* lost or malformed ACK: no immediate replay */ }
      requireValue((await verify(scope)).state==="verified","Cannot reverify original server");
      const result=await reconcile(scope,record);
      return result;
    } catch { return unknown("Unverified ownership, scope, request, or response"); }
  }
  async function inspect(rawScope,key) {
    try {
      const scope=scopeValue(rawScope), prior=await journal.get(key);
      requireValue(prior && prior.scopeJSON===binding(scope),"No matching request");
      requireValue((await verify(scope)).state==="verified","Cannot verify original server");
      const result=await reconcile(scope,prior);
      return result;
    } catch {return unknown("Cannot reconcile request");}
  }
  // A bounded full replay is deliberately required by this isolated prototype.
  // Large logs remain unknown, never silently accepted or partially replayed.
  async function finiteReplay(scope,after) {
    requireValue(Number.isSafeInteger(after)&&after>=-1,"Invalid cursor");
    const p=await call("GET","/api/experimental/session/"+encodeURIComponent(scope.sessionID)+
      "/log?"+(after<0?"":"after="+after+"&")+"follow=false",undefined,true,true);
    requireValue(p.status===200,"Log unavailable");
    let cursor=after, events=[], synced=false;
    const frames=p.value.replaceAll("\r\n","\n").split("\n\n");
    requireValue(frames.pop()==="","Incomplete SSE stream");
    for(const frame of frames) {
      if(!frame || frame.split("\n").every(l=>l.startsWith(":")))continue;
      requireValue(!synced,"Unexpected event after synchronization");
      const lines=frame.split("\n");
      const tag=lines.find(l=>l.startsWith("event:"))?.slice(6).trim();
      requireValue(tag!=="effect/http-api/stream/failure","Provider replay failure");
      const data=lines.filter(l=>l.startsWith("data:")).map(l=>l.slice(5).trimStart()).join("\n");
      requireValue(data,"Missing event");
      let e=JSON.parse(data); if(typeof e==="string")e=JSON.parse(e);
      if(e?.type==="log.synced"){
        requireValue(e.aggregateID===scope.sessionID && (cursor<0?e.seq===undefined:e.seq===cursor),"Log synchronization mismatch");
        synced=true;continue;
      }
      requireValue(e?.durable?.aggregateID===scope.sessionID && e.data?.sessionID===scope.sessionID &&
        Number.isSafeInteger(e.durable.seq) && e.durable.seq===cursor+1 && typeof e.type==="string","Log identity or sequence gap");
      cursor=e.durable.seq; events.push(e);
    }
    requireValue(synced,"Missing log synchronization watermark");
    return {cursor,events};
  }
  async function capability(rawScope){
    try{return await verify(scopeValue(rawScope));}
    catch{return unknown("Read-only capability verification failed");}
  }
  async function readLog(rawScope,after) {
    try {
      const scope=scopeValue(rawScope);
      requireValue(Number.isSafeInteger(after)&&after>=-1,"Invalid cursor");
      requireValue((await verify(scope)).state==="verified","Cannot verify original server");
      const replay=await finiteReplay(scope,after);
      const events=replay.events.filter(e=>/^session\.(execution\.(started|succeeded|failed|interrupted)|inbox\.(delivered|enqueued|cancelled))$/.test(e.type))
        .map(e=>({type:e.type,seq:e.durable.seq,...(e.data.inboxID?{inboxID:e.data.inboxID}:{})}));
      return {state:"observed",cursor:replay.cursor,events,fallback:false};
    }catch{return {...unknown("Durable event replay unavailable"),cursor:after};}
  }
  async function interrupt(){
    return {state:"unsupported",reason:"Exact execution-generation CAS unavailable",fallback:false};
  }
  return {capability,submit,inspect,readLog,interrupt};

}
module.exports={createManagedOpenCode,VERSION};

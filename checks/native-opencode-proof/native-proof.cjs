"use strict";
// Generic synthetic native validation fixture: protocol is unverified until a
// hosted, checksum-pinned, fully isolated run passes. No production wiring.
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const http=require("node:http");
const {spawn,spawnSync}=require("node:child_process");
const {createHash,randomBytes}=require("node:crypto");
const {createManagedOpenCode,VERSION}=require("./opencode-managed.cjs");
const {BASENAME,initializeIsolatedStore,openIsolatedManagedStore}=require("./opencode-managed-journal.cjs");
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const digest=x=>createHash("sha256").update(x).digest("hex");
const fail=(ok,msg)=>{if(!ok)throw Error(msg);};
const deadline=Date.now()+180000;
let stage="isolation";
async function until(fn,description){
  const end=Math.min(deadline,Date.now()+30000);
  for(;;){
    const value=await fn();if(value)return value;
    fail(Date.now()<end,"Timeout: "+description);await pause(50);
  }
}
function gate(){
  fail(process.platform==="linux"&&process.arch==="x64"&&process.getuid?.()===65534&&process.geteuid?.()===65534&&
    process.getgid?.()===65534&&process.getgroups().every(g=>g===65534),"Dedicated unprivileged proof identity missing");
  const status=fs.readFileSync("/proc/self/status","utf8");
  for(const name of ["CapInh","CapPrm","CapEff","CapBnd","CapAmb"])fail(new RegExp("^"+name+":\\s+0+$","m").test(status),"Retained capabilities");
  fail(/^NoNewPrivs:\s+1$/m.test(status),"Privilege elevation not disabled");
  fail(/^net:\[[0-9]+\]$/.test(process.env.EXPECTED_NET_NS||"")&&
    fs.readlinkSync("/proc/self/ns/net")===process.env.EXPECTED_NET_NS,"Network namespace mismatch");
  const allow=new Set(["PATH","HOME","XDG_CONFIG_HOME","XDG_DATA_HOME","XDG_CACHE_HOME","XDG_STATE_HOME","XDG_RUNTIME_DIR","USER","LOGNAME","TMPDIR","LC_ALL","EXPECTED_NET_NS"]);
  fail(Object.keys(process.env).every(k=>allow.has(k))&&process.env.HOME==="/work/home"&&
    ["XDG_CONFIG_HOME","XDG_DATA_HOME","XDG_CACHE_HOME","XDG_STATE_HOME","XDG_RUNTIME_DIR"].every(k=>/^\/work\/[a-z]+$/.test(process.env[k]||"")),"Unexpected credential/environment scope");
  fail(fs.readdirSync("/home").length===0&&fs.readdirSync("/run").length===0&&
    fs.readdirSync("/work").length===0&&fs.readFileSync("/etc/resolv.conf","utf8")==="","Nonempty home/run/work or external resolver");
  const ip=(...args)=>{
    const r=spawnSync("/usr/sbin/ip",args,{encoding:"utf8",timeout:3000});
    fail(r.status===0,"Namespace probe unavailable");return JSON.parse(r.stdout);
  };
  const links=ip("-j","link","show");
  fail(links.length===1&&links[0].ifname==="lo"&&links[0].flags.includes("UP"),"External interface or unusable loopback");
  for(const family of ["-4","-6"]){
    const routes=ip("-j",family,"route","show","table","all");
    fail(routes.every(r=>r.dev==="lo"&&r.dst!=="default"&&!r.gateway),"Unexpected route");
    const probe=spawnSync("/usr/sbin/ip",[family,"route","get",family==="-4"?"198.51.100.1":"2001:db8::1"],{timeout:3000});
    fail(Number.isInteger(probe.status)&&probe.status!==0&&/Network is unreachable|No route to host/i.test(probe.stderr?.toString()||""),"External destination routable or probe unavailable");
  }
}
function loopbackRequest(port,auth,method,route,body,discard=false){
  return new Promise((resolve,reject)=>{
    const bytes=body===undefined?undefined:Buffer.from(JSON.stringify(body));
    const req=http.request({hostname:"127.0.0.1",port,path:route,method,agent:false,
      signal:AbortSignal.timeout(5000),headers:{...(auth?{authorization:auth}:{}),accept:"application/json",...(bytes?{"content-type":"application/json","content-length":bytes.length}:{})}},
      async res=>{
        if(discard){res.destroy();resolve({discarded:true});return;}
        if(res.statusCode!==200){const code=res.statusCode;res.destroy();resolve({status:code,body:null});return;}
        try{
          const chunks=[];let size=0;
          for await(const b of res){size+=b.length;fail(size<=2*1024*1024,"Native response too large");chunks.push(b);}
          fail(res.complete,"Native response incomplete");
          const text=Buffer.concat(chunks).toString("utf8");
          resolve({status:res.statusCode,body:text?JSON.parse(text):null});
        }catch(e){reject(e);}
      });
    req.on("error",reject);req.end(bytes);
  });
}
async function listen(server){
  await new Promise((resolve,reject)=>{server.once("error",reject);server.listen(0,"127.0.0.1",resolve);});
  return server.address().port;
}
async function freePort(){
  const s=http.createServer();const p=await listen(s);await new Promise(r=>s.close(r));return p;
}
function markerCount(call,marker){
  const msg=call.body.messages;
  fail(Array.isArray(msg),"Native chat messages missing");
  return msg.filter(m=>m.role==="user").map(m=>typeof m.content==="string"?m.content:
    Array.isArray(m.content)?m.content.filter(p=>p.type==="text"&&typeof p.text==="string").map(p=>p.text).join("\n"):"")
    .reduce((sum,text)=>sum+text.split(marker).length-1,0);
}
function createMock(){
  const calls=[];let error=null;
  const model="uwa-native-mock-coder";
  const server=http.createServer(async(req,res)=>{
    try{
      if(req.method==="GET"&&req.url==="/v1/models"){
        res.writeHead(200,{"content-type":"application/json"});res.end(JSON.stringify({object:"list",data:[{id:model,object:"model",created:0,owned_by:"synthetic"}]}));return;
      }
      fail(req.method==="POST"&&req.url==="/v1/chat/completions","Unexpected local mock route");
      let raw="";for await(const b of req){raw+=b;fail(raw.length<=2*1024*1024,"Mock request too large");}
      const body=JSON.parse(raw);fail(body.model===model&&body.stream===true&&Array.isArray(body.messages),"Wrong model or nonstreaming request");
      fail(calls.length<4,"Unexpected additional native model call");
      const call={body,res,finished:false,closedEarly:false,index:calls.length+1};
      calls.push(call);res.once("close",()=>{if(!call.finished)call.closedEarly=true;});
      res.writeHead(200,{"content-type":"text/event-stream","cache-control":"no-cache"});res.flushHeaders();
      chunk(call,{role:"assistant"});chunk(call,{content:"synthetic in-progress"});
      // The harness controls every response boundary, not delays or races.
    }catch(e){error=e;res.destroy();}
  });
  function chunk(call,delta,finish_reason=null){
    fail(!call.finished&&!call.closedEarly,"Model stream closed before boundary");
    call.res.write("data: "+JSON.stringify({id:"chatcmpl-synthetic-"+call.index,object:"chat.completion.chunk",created:1,model,
      choices:[{index:0,delta,finish_reason}]})+"\n\n");
  }
  function finish(call,reason){
    chunk(call,{},reason);
    call.res.write("data: "+JSON.stringify({id:"chatcmpl-synthetic-"+call.index,object:"chat.completion.chunk",created:1,model,choices:[],
      usage:{prompt_tokens:32,completion_tokens:8,total_tokens:40}})+"\n\n");
    call.finished=true;call.res.end("data: [DONE]\n\n");
  }
  function releaseRead(call,fixture){
    const exposed=call.body.tools?.filter(x=>x.type==="function"&&x.function?.name==="read")||[];
    fail(exposed.length===1,"Exactly one native read-only tool required");
    const schema=exposed[0].function.parameters,props=schema?.properties;
    fail(props&&typeof props==="object","Missing native read schema");
    const fields=["filePath","path"].filter(k=>props[k]?.type==="string");
    fail(fields.length===1,"Unsupported native read path schema");
    const key=fields[0],args={[key]:fixture};
    for(const required of schema.required||[]){
      if(required===key)continue;
      fail(["offset","limit"].includes(required)&&["integer","number"].includes(props[required]?.type),"Unsupported mandatory read argument");
      args[required]=1;
    }
    chunk(call,{tool_calls:[{index:0,id:"call_synthetic_read",type:"function",function:{name:"read",arguments:JSON.stringify(args)}}]});
    finish(call,"tool_calls");
  }
  function releaseText(call){chunk(call,{content:"synthetic finished"});finish(call,"stop");}
  async function callAt(n){
    return until(()=>{if(error)throw error;return calls[n-1];},"actual native model call "+n);
  }
  return {server,calls,callAt,releaseRead,releaseText,getError:()=>error};
}
function procGeneration(pid){
  const stat=fs.readFileSync("/proc/"+pid+"/stat","utf8");
  const fields=stat.slice(stat.lastIndexOf(")")+2).split(" ");
  fail(fields[0]!=="Z"&&fields[19],"Native process is not live");
  return fields[19];
}
async function run(){
  gate();stage="verified archive binary";
  const binary=process.argv[2];
  fail(typeof binary==="string"&&binary.startsWith("/inputs/native/")&&fs.realpathSync(binary).startsWith("/inputs/native/"),"Verified binary path missing");
  const v=spawnSync(binary,["--version"],{encoding:"utf8",timeout:10000,env:process.env});
  fail(v.status===0&&v.stdout.trim()===VERSION,"Actual native version not pinned");
  for(const dir of [process.env.HOME,process.env.XDG_CONFIG_HOME,process.env.XDG_DATA_HOME,process.env.XDG_CACHE_HOME,process.env.XDG_STATE_HOME,process.env.XDG_RUNTIME_DIR,"/work/project"])
    fs.mkdirSync(dir,{recursive:true,mode:0o700});
  const root="/work/project",fixture=root+"/only-read.txt";
  fs.writeFileSync(fixture,"synthetic-read-only-fixture\n",{mode:0o400});
  const fixtureHash=digest(fs.readFileSync(fixture));
  let mock=createMock(),native,store;
  try{
    const mockPort=await listen(mock.server),nativePort=await freePort();
    const password=randomBytes(24).toString("hex"),accountScope="synthetic_account_"+randomBytes(8).toString("hex"),ownerGeneration="native_"+randomBytes(16).toString("hex");
    const auth="Basic "+Buffer.from("opencode:"+password).toString("base64");
    const permissions=[{action:"*",resource:"*",effect:"deny"},{action:"read",resource:fixture,effect:"allow"}];
    const config={update:"disable",model:"local/coder",snapshots:false,formatter:false,
      policies:[{action:"provider.use",resource:"*",effect:"deny"},{action:"provider.use",resource:"local",effect:"allow"}],
      permissions,agents:{title:{disabled:true},summary:{disabled:true}},
      providers:{local:{name:"Synthetic local proof",package:"@opencode/ai/providers/openai-compatible",
        settings:{baseURL:"http://127.0.0.1:"+mockPort+"/v1"},models:{coder:{modelID:"uwa-native-mock-coder",
          capabilities:{tools:true,input:["text"],output:["text"]},limit:{context:32768,output:8192}}}}}};
    fs.mkdirSync(process.env.XDG_CONFIG_HOME+"/opencode",{mode:0o700});
    fs.writeFileSync(process.env.XDG_CONFIG_HOME+"/opencode/opencode.json",JSON.stringify(config),{mode:0o600});
    stage="native server startup";
    native=spawn(binary,["serve","--hostname","127.0.0.1","--port",String(nativePort)],{cwd:root,
      env:{...process.env,OPENCODE_PASSWORD:password},stdio:["ignore","ignore","ignore"],shell:false});
    await new Promise((resolve,reject)=>{native.once("spawn",resolve);native.once("error",reject);});
    const startTime=procGeneration(native.pid),origin="http://127.0.0.1:"+nativePort;
    const owner={port:nativePort,pid:native.pid,generation:ownerGeneration,accountScope,username:"opencode",password,cliVersion:VERSION,
      assertOwned:async(g,p,port)=>{try{return g===ownerGeneration&&p===native.pid&&port===nativePort&&native.exitCode===null&&native.signalCode===null&&procGeneration(p)===startTime;}catch{return false;}}};
    const api=(method,route,body,authorization=auth,discard=false)=>loopbackRequest(nativePort,authorization,method,route,body,discard);
    await until(async()=>{
      fail(native.exitCode===null&&native.signalCode===null,"Native server exited");
      try{const x=await api("GET","/api/info");return x.status===200&&x.body?.version===VERSION&&x.body.pid===native.pid&&x.body.urls?.includes(origin);}
      catch{return false;}
    },"authenticated pinned native identity");
    stage="actual native session creation";
    const created=await api("POST","/api/session",{title:"Synthetic native boundary proof",location:{directory:root},model:{providerID:"local",id:"coder"},permissions});
    fail(created.status===200&&/^ses[A-Za-z0-9_-]{1,157}$/.test(created.body?.data?.id||""),"Native session creation failed");
    const sessionID=created.body.data.id,base="/api/session/"+encodeURIComponent(sessionID);
    const unauthed=await api("GET",base,undefined,null);fail(unauthed.status===401,"Native authentication challenge failed");
    const session=await api("GET",base);
    const s=session.body?.data;
    fail(session.status===200&&s?.id===sessionID&&s.location?.directory===root&&s.model?.providerID==="local"&&s.model?.id==="coder","Native scope mismatch");
    const scope={sessionID,projectID:s.projectID,accountScope,root,providerID:"local",modelID:"coder"};
    const scopeJSON=JSON.stringify([origin,VERSION,ownerGeneration,native.pid,{...scope,variant:null}]);
    const lane={nodeID:"synthetic-node",primaryID:"synthetic-primary",botID:"synthetic-bot",root,executionGeneration:"synthetic-execution-1",scopeJSON};
    const dbPath="/work/"+BASENAME;
    initializeIsolatedStore(dbPath);store=openIsolatedManagedStore(dbPath);store.claim(lane);
    let journal=store.forLane(lane),adapter=createManagedOpenCode(owner,journal);
    const intent=(key,text,delivery)=>({key,text,delivery,scopeJSON,id:"msg_"+digest("uwa-opencode:"+scopeJSON+":"+key),
      fingerprint:digest(JSON.stringify([scopeJSON,key,text,delivery]))});
    const initial=intent("initial","UWA_NATIVE_INITIAL_7F1","steer"),queue=intent("queue","UWA_NATIVE_QUEUE_7F2","queue"),
      steer=intent("steer","UWA_NATIVE_STEER_7F3","steer"),lost=intent("lost","UWA_NATIVE_ACK_DISCARD_7F4","queue");
    async function submit(r){
      const result=await adapter.submit(scope,r.key,r.text,r.delivery);
      journal.observe(r,result);return result;
    }
    async function inspect(r,expected){
      return until(async()=>{const status=await adapter.inspect(scope,r.key);if(status.state===expected){journal.observe(r,status);return status;}return null;},"request "+r.key+" "+expected);
    }
    async function log(){
      const got=await adapter.readLog(scope,-1);fail(got.state==="observed","Native durable log unavailable");return got.events;
    }
    function markers(call,expect){
      for(const r of [initial,queue,steer,lost])fail(markerCount(call,r.text)===(expect.includes(r.key)?1:0),"Actual model input marker mismatch on call "+call.index+" / "+r.key);
    }
    stage="real native capability";
    fail((await adapter.capability(scope)).state==="verified","Native capability not verified");
    stage="hold initial native model stream";
    const seed=await submit(initial);fail(["admitted","delivered"].includes(seed.state),"Initial prompt not admitted");
    const one=await mock.callAt(1);markers(one,["initial"]);await inspect(initial,"delivered");
    stage="same-session queue then steer while first call remains held";
    fail((await submit(queue)).state==="admitted","Queue was not merely admitted");
    fail((await submit(steer)).state==="admitted","Steer was not merely admitted");
    fail((await adapter.inspect(scope,queue.key)).state==="admitted"&&(await adapter.inspect(scope,steer.key)).state==="admitted","Admission/delivery distinction lost");
    fail(mock.calls.length===1&&!one.closedEarly&&!one.finished,"First stream unexpectedly interrupted");
    stage="actual read-only tool and next model call";
    mock.releaseRead(one,fixture);
    const two=await mock.callAt(2);markers(two,["initial","steer"]);
    fail(JSON.stringify(two.body.messages).includes("synthetic-read-only-fixture"),"Actual read-only tool result absent from next call");
    await inspect(steer,"delivered");
    fail((await adapter.inspect(scope,queue.key)).state==="admitted","Queue delivered during active work");
    mock.releaseText(two);
    stage="queued item runs only after active work";
    const three=await mock.callAt(3);markers(three,["initial","steer","queue"]);await inspect(queue,"delivered");mock.releaseText(three);
    await until(async()=>{const events=await log(),del=events.find(e=>e.type==="session.inbox.delivered"&&e.inboxID===queue.id);
      return del&&events.some(e=>e.seq>del.seq&&e.type==="session.execution.succeeded");},"native execution completion after queue");
    stage="application-level ACK discarded from actual native POST";
    assert.equal((await journal.reserve(lost)).created,true);
    // Send exactly once, intentionally discard all response status/body. This
    // proves application-level ACK discard, not a real network interruption.
    const dropped=await api("POST",base+"/prompt",{id:lost.id,text:lost.text,delivery:lost.delivery,resume:true,metadata:{uwaRequestFingerprint:lost.fingerprint}},auth,true);
    fail(dropped.discarded===true,"ACK discard fixture failed");
    store.close();store=openIsolatedManagedStore(dbPath);journal=store.forLane(lane);adapter=createManagedOpenCode(owner,journal);
    const four=await mock.callAt(4);markers(four,["initial","steer","queue","lost"]);
    const recovered=await adapter.submit(scope,lost.key,lost.text,lost.delivery);
    fail(recovered.state==="delivered"&&recovered.id===lost.id,"Original native ID not reconciled after discarded ACK");
    journal.observe(lost,recovered);mock.releaseText(four);
    stage="native history and exact-once log evidence";
    await until(async()=>{const events=await log(),del=events.find(e=>e.type==="session.inbox.delivered"&&e.inboxID===lost.id);
      return del&&events.some(e=>e.seq>del.seq&&e.type==="session.execution.succeeded");},"native execution completion after ACK discard");
    const events=await log();
    for(const r of [initial,queue,steer,lost]){
      fail(events.filter(e=>e.inboxID===r.id&&e.type==="session.inbox.enqueued").length===1&&events.filter(e=>e.inboxID===r.id&&e.type==="session.inbox.delivered").length===1,"Duplicate or missing native inbox event");
      const m=await api("GET",base+"/message/"+encodeURIComponent(r.id));
      fail(m.status===200&&m.body?.data?.id===r.id&&m.body.data.text===r.text&&m.body.data.metadata?.uwaRequestFingerprint===r.fingerprint,"Native per-ID history mismatch");
    }
    fail(!events.some(e=>e.type==="session.execution.interrupted"),"Proof unexpectedly interrupted execution");
    fail(mock.calls.length===4&&!mock.getError()&&mock.calls.every(c=>c.finished&&!c.closedEarly),"Unexpected model activity");
    fail(digest(fs.readFileSync(fixture))===fixtureHash,"Fixture changed unexpectedly");
    const end=await api("GET",base);fail(end.status===200&&end.body?.data?.id===sessionID,"Native session changed");
    console.log(JSON.stringify({proof:"native-opencode-model-boundary",version:VERSION,network:"loopback-only",sameSession:true,actualModelCalls:4,
      firstStreamInterrupted:false,steerBeforeQueued:true,admissionDistinguished:true,ackKind:"application-level discard",duplicateInboxAdmissions:0,productionIntegration:false}));
  }finally{
    if(store)store.close();
    if(native&&native.exitCode===null&&native.signalCode===null){native.kill("SIGTERM");await pause(150);if(native.exitCode===null&&native.signalCode===null)native.kill("SIGKILL");}
    mock.server.closeAllConnections();await new Promise(r=>mock.server.close(r));
  }
}
run().catch(e=>{console.error("Native proof failed closed at "+stage+": "+e.message);process.exitCode=1;});

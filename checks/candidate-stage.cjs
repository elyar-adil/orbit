// Current-runtime exact epoch candidate bytes are never executed. Uses the
// existing two actual disposable OpenSSH accounts and a second desktop IPC
// child whose accepted response is deliberately discarded.
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),{fork}=require("node:child_process"),{randomUUID,createHash,generateKeyPairSync}=require("node:crypto");
const channel=require("../remote-channel.cjs"),remote=require("../remote-daemon.cjs"),identity=require("../server-identity.cjs"),{service}=require("../service.cjs");
const hash=x=>createHash("sha256").update(x).digest("hex");
module.exports=async function fixture({a,b,owner,cli,dir}){
  const runtime=remote.runtimeFingerprint(),pin=service("server.lookup",{target:a.ssh,nodeId:a.binding.nodeId}),pinB=service("server.lookup",{target:b.ssh,nodeId:b.binding.nodeId});
  const req=(method,data)=>channel.request(pin,method,data);
  const rootA=path.join(dir,"a",".uwa"),rootB=path.join(dir,"b",".uwa"),candRoot=path.join(rootA,"maintenance-candidates");
  const original=remote.runtimeManifest(),files=Object.fromEntries(Object.keys(original).map(name=>[name,fs.readFileSync(path.join(__dirname,"..",name),"utf8")]));
  // The declared source is explicitly metadata, not a Git provenance proof.
  const sourceRevision="a".repeat(40),candidateFiles={...files,"nodes.cjs":files["nodes.cjs"]+"\n// inactive candidate fixture only\n"};
  const manifest=Object.fromEntries(Object.entries(candidateFiles).map(([name,text])=>[name,hash(text)]));
  const candidateRuntime=remote.runtimeFingerprint(manifest),candidate={sourceRevision,candidateRuntime,manifest,files:candidateFiles};
  assert.notEqual(candidateRuntime,runtime);
  const exactA=["--node",a.binding.nodeId,"--runtime",runtime],exactB=["--node",b.binding.nodeId,"--runtime",runtime];
  const activeSnapshot=side=>{
    const home=side==="a"?rootA:rootB,active=path.join(home,"remote-runtime");
    return Object.fromEntries(fs.readdirSync(active).sort().map(name=>[name,hash(fs.readFileSync(path.join(active,name)))]));
  };
  const currentA=activeSnapshot("a"),currentB=activeSnapshot("b"),pidA=cli("service","status","--ssh",a.ssh).pid,pidB=cli("service","status","--ssh",b.ssh).pid;
  const nodeKeyA=owner("a","server","key").fingerprint,nodeKeyB=owner("b","server","key").fingerprint;
  const fake={nodeId:a.binding.nodeId,runtime,serverFingerprint:pin.fingerprint,epochId:randomUUID()};
  const stageData=(scope,extra={})=>({...scope,key:"candidate-one",...candidate,...extra});
  await assert.rejects(req("maintenance.candidateStage",stageData(fake)),/Exact live sealed/);
  assert(!fs.existsSync(candRoot));
  const seal=owner("a","maintenance","seal",...exactA,"--key","candidate-stage-epoch");
  const scope={...fake,epochId:seal.epoch.id};
  const dbFile=path.join(rootA,"service","state.sqlite"),dbHash=hash(fs.readFileSync(dbFile));
  const absent=()=>req("maintenance.candidateStatus",scope),final=path.join(candRoot,scope.epochId);
  assert.equal((await absent()).state,"absent");
  await assert.rejects(req("maintenance.candidateStage",stageData({...scope,epochId:randomUUID()})),/Exact live sealed/);
  await assert.rejects(req("maintenance.candidateStage",stageData({...scope,nodeId:b.binding.nodeId})),/same-session/);
  await assert.rejects(req("maintenance.candidateStage",stageData({...scope,serverFingerprint:"0".repeat(64)})),/same-session/);
  await assert.rejects(channel.request(pinB,"maintenance.candidateStage",stageData(scope)),/same-session/);
  const pair=generateKeyPairSync("ed25519"),publicKey=pair.publicKey.export({type:"spki",format:"pem"});
  await assert.rejects(channel.request({...pin,publicKey,fingerprint:identity.fingerprint(publicKey)},"maintenance.candidateStage",stageData(scope)),/fingerprint|signature|mismatch/);
  const wrongManifest={...manifest};delete wrongManifest["nodes.cjs"];
  await assert.rejects(req("maintenance.candidateStage",stageData(scope,{manifest:wrongManifest})),/complete fixed/);
  await assert.rejects(req("maintenance.candidateStage",stageData(scope,{files:{...candidateFiles,"../escape":"no"}})),/inventory/);
  await assert.rejects(req("maintenance.candidateStage",stageData(scope,{candidateRuntime:"0".repeat(64)})),/manifest\/runtime/);
  await assert.rejects(req("maintenance.candidateStage",stageData(scope,{sourceRevision:"not-a-sha"})),/source revision/);
  const tooLarge={...candidateFiles,"nodes.cjs":candidateFiles["nodes.cjs"]+"x".repeat(351*1024-Object.values(candidateFiles).reduce((n,v)=>n+Buffer.byteLength(v),0))};
  const largeManifest=Object.fromEntries(Object.entries(tooLarge).map(([k,v])=>[k,hash(v)]));
  await assert.rejects(req("maintenance.candidateStage",stageData(scope,{files:tooLarge,manifest:largeManifest,candidateRuntime:remote.runtimeFingerprint(largeManifest)})),/bounded bundle size/);
  // Last input byte mismatch after preceding files are written. A caught
  // failure cleans only the exclusively created owned directory.
  await assert.rejects(req("maintenance.candidateStage",stageData(scope,{files:{...candidateFiles,"nodes.cjs":candidateFiles["nodes.cjs"]+"bad"}})),/checksum mismatch: nodes.cjs/);
  assert(!fs.existsSync(final));assert(!fs.existsSync(final+".intent.json"));assert.equal((await absent()).state,"absent");
  assert.equal(hash(fs.readFileSync(dbFile)),dbHash);
  // A second previously authenticated desktop receives real acceptance but
  // intentionally loses its IPC reply; another pinned client recovers exact
  // immutable candidate, then the explicit local-bundle CLI replays it.
  const client=fork(path.join(__dirname,"maintenance-channel-client.cjs"),[],{stdio:["ignore","ignore","ignore","ipc"]});
  function ask(method,data={},drop=false){return new Promise((resolve,reject)=>{
    const id=randomUUID(),timeout=setTimeout(()=>{client.off("message",listener);reject(Error("candidate fixture timeout"))},30000);
    function listener(r){if(r.id!==id)return;clearTimeout(timeout);client.off("message",listener);resolve(r);}
    client.on("message",listener);client.send({id,pin,method,data,drop});
  });}
  try{
    assert((await ask("server.status")).value.admissionSealed);
    const dropped=await ask("maintenance.candidateStage",stageData(scope),true);
    assert(dropped.dropped&&dropped.proofs===1);
  }finally{if(client.connected)client.send({stop:true});}
  const accepted=await absent();
  assert.equal(accepted.state,"validated-inactive");assert.equal(accepted.candidateRuntime,candidateRuntime);
  assert(!accepted.executed&&!accepted.upgradeSupported&&!accepted.quiescenceVerified);
  const bundleFile=path.join(dir,"inactive-candidate.json");fs.writeFileSync(bundleFile,JSON.stringify(candidate),{mode:0o600});
  const cliArgs=["--ssh",a.ssh,"--node",a.binding.nodeId,"--epoch",scope.epochId];
  assert.deepEqual(cli("server","candidate-status",...cliArgs),accepted);
  assert.deepEqual(cli("server","candidate-stage",...cliArgs,"--key","candidate-one","--candidate-file",bundleFile),accepted);
  assert.equal(fs.statSync(final).mode&0o777,0o700);
  assert.deepEqual(fs.readdirSync(final).sort(),[...Object.keys(manifest),"candidate.json"].sort());
  for(const [name,digest] of Object.entries(manifest)){
    const p=path.join(final,name);
    assert(fs.lstatSync(p).isFile()&&fs.statSync(p).mode%512===0o600);
    assert.equal(hash(fs.readFileSync(p)),digest);
  }
  await assert.rejects(req("maintenance.candidateStage",stageData(scope,{key:"candidate-overwrite"})),/metadata\/epoch\/intent mismatch/);
  await assert.rejects(req("maintenance.candidateStage",stageData(scope,{files:{...candidateFiles,"nodes.cjs":"bad"}})),/replay checksum mismatch/);
  const marker=final+".intent.json",markerBytes=fs.readFileSync(marker);
  assert.equal(fs.statSync(marker).mode&0o777,0o600);
  assert.equal(JSON.parse(markerBytes).key,"candidate-one");
  // Loss of either half is not treated as a clean new epoch. Keep the
  // other half, refuse overwrite/recreate, restore only our own fixture.
  const withheld=path.join(dir,"withheld-intent");fs.renameSync(marker,withheld);
  await assert.rejects(absent(),/Incomplete inactive candidate/);
  await assert.rejects(req("maintenance.candidateStage",stageData(scope)),/Incomplete inactive candidate/);
  fs.renameSync(withheld,marker);
  fs.writeFileSync(marker,"fixture corrupted intent");
  await assert.rejects(absent(),/durable intent checksum mismatch/);
  fs.writeFileSync(marker,markerBytes);
  assert.deepEqual(await absent(),accepted);
  const stageNode=path.join(final,"nodes.cjs");fs.writeFileSync(stageNode,"fixture tampered inactive bytes");
  await assert.rejects(absent(),/checksum\/size mismatch/);
  await assert.rejects(req("maintenance.candidateStage",stageData(scope)),/checksum\/size mismatch/);
  assert.equal(fs.readFileSync(stageNode,"utf8"),"fixture tampered inactive bytes","tampered committed directory retained; no overwrite");
  const sentinel=path.join(dir,"candidate-sentinel");fs.writeFileSync(sentinel,"outside sentinel");
  fs.unlinkSync(stageNode);fs.symlinkSync(sentinel,stageNode);
  await assert.rejects(absent(),/symbolic|symlink|ELOOP/i);
  assert.equal(fs.readFileSync(sentinel,"utf8"),"outside sentinel");
  assert.equal(hash(fs.readFileSync(dbFile)),dbHash);
  assert.deepEqual(activeSnapshot("a"),currentA);assert.equal(cli("service","status","--ssh",a.ssh).pid,pidA);
  assert.equal(owner("a","server","key").fingerprint,nodeKeyA);
  owner("a","maintenance","release",scope.epochId,...exactA);
  await assert.rejects(absent(),/Exact live sealed/);
  assert(fs.existsSync(final),"released epoch leaves inactive candidate, not upgrade or automatic delete");
  // Symlink at the fixed candidate root on other node cannot be followed.
  const sealB=owner("b","maintenance","seal",...exactB,"--key","candidate-other-epoch");
  const scopeB={nodeId:b.binding.nodeId,runtime,serverFingerprint:pinB.fingerprint,epochId:sealB.epoch.id};
  const other=path.join(dir,"outside-candidate-fixture");fs.mkdirSync(other,{mode:0o700});
  const link=path.join(rootB,"maintenance-candidates");fs.symlinkSync(other,link);
  await assert.rejects(channel.request(pinB,"maintenance.candidateStage",stageData(scopeB)),/Unsafe private candidate directory/);
  assert.deepEqual(fs.readdirSync(other),[]);fs.unlinkSync(link);
  owner("b","maintenance","release",scopeB.epochId,...exactB);
  assert.deepEqual(activeSnapshot("b"),currentB);assert.equal(cli("service","status","--ssh",b.ssh).pid,pidB);
  assert.equal(owner("b","server","key").fingerprint,nodeKeyB);
  assert(!owner("a","maintenance","status").admissionSealed&&!owner("b","maintenance","status").admissionSealed);
  console.log("PASS actual two SSH inactive candidate: exact epoch/current pin, wrong node/key/manifest/size refusal, partial cleanup, immutable same-key lost-reply recovery, private verified bytes, symlink/tamper rejection, no active runtime/DB/key/PID mutation");
};

const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const crypto=require("node:crypto"),identity=require("../server-identity.cjs"),{service}=require("../service.cjs");
test("explicit server pin, same-session key proof and directional authenticated frames fail closed",t=>{
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-server-proof-")),prior=process.env.UWA_STATE_DIR;
  process.env.UWA_STATE_DIR=path.join(temp,"service");
  t.after(()=>{if(prior===undefined)delete process.env.UWA_STATE_DIR;else process.env.UWA_STATE_DIR=prior;fs.rmSync(temp,{recursive:true,force:true});});
  const key=service("server.key"),endpoint={target:"fixture",port:"",nodeId:key.nodeId};
  assert.match(key.fingerprint,/^[a-f0-9]{64}$/);
  assert(!JSON.stringify(key).includes("PRIVATE KEY"));
  assert.deepEqual(service("server.key"),key);
  assert.equal(service("server.lookup",endpoint),null);
  assert.deepEqual(service("server.policy",endpoint),{pin:null,required:false});
  assert.throws(()=>service("server.pin",{...endpoint,publicKey:key.publicKey,fingerprint:"0".repeat(64)}),/fingerprint required/);
  const pin=service("server.pin",{...endpoint,publicKey:key.publicKey,fingerprint:key.fingerprint});
  assert.deepEqual(service("server.lookup",endpoint),pin);
  assert.throws(()=>service("server.lookup",{...endpoint,nodeId:"wrong-node"}),/another server node/);
  const other=crypto.generateKeyPairSync("ed25519"),otherPub=other.publicKey.export({format:"pem",type:"spki"});
  assert.throws(()=>service("server.pin",{...endpoint,publicKey:otherPub,fingerprint:identity.fingerprint(otherPub)}),/pin changed/);
  assert.throws(()=>service("server.key",{},{credential:"unbound"}),/credential/);
  const {trackedRun}=require("../service.cjs");
  const bot=service("bot.create",{name:"Channel Fixture",agent:"opencode",inboxRoot:temp});
  let finish,cred;
  trackedRun({botId:bot.id,agent:"opencode",root:temp,prompt:"fixture"},()=>{},(q,emit)=>{finish=emit;cred=q.serviceCredential;return {kill(){}};});
  try{
    assert.throws(()=>service("server.key",{},{credential:cred}),/cannot administer/);
    assert.throws(()=>service("server.pin",{...endpoint,publicKey:key.publicKey,fingerprint:key.fingerprint},{credential:cred}),/cannot administer/);
  }finally{finish({done:true,exitCode:0});}
  const client=crypto.generateKeyPairSync("x25519"),server=crypto.generateKeyPairSync("x25519");
  const cp=client.publicKey.export({format:"pem",type:"spki"}),sp=server.publicKey.export({format:"pem",type:"spki"}),nonce=crypto.randomBytes(32).toString("hex");
  const runtime=require("../remote-daemon.cjs").runtimeFingerprint();
  const proof=service("server.handshake",{nodeId:key.nodeId,runtime,clientNonce:nonce,clientPublicKey:cp,serverPublicKey:sp});
  const hello=identity.verifyHello(proof,pin,runtime,nonce,cp);
  assert.throws(()=>identity.verifyHello(proof,pin,runtime,"0".repeat(64),cp),/mismatch/);
  assert.throws(()=>identity.verifyHello({...proof,hello:{...proof.hello,runtime:"wrong"}},pin,runtime,nonce,cp),/mismatch/);
  assert.throws(()=>identity.verifyHello({...proof,hello:{...proof.hello,capabilities:[]}},pin,runtime,nonce,cp),/mismatch/);
  assert.throws(()=>identity.verifyHello({...proof,signature:crypto.sign(null,Buffer.from(JSON.stringify(proof.hello)),other.privateKey).toString("hex")},pin,runtime,nonce,cp),/signature/);
  const relay=crypto.generateKeyPairSync("x25519");
  const relayPub=relay.publicKey.export({format:"pem",type:"spki"});
  const replaced=service("server.handshake",{nodeId:key.nodeId,runtime,clientNonce:nonce,clientPublicKey:relayPub,serverPublicKey:sp});
  assert.throws(()=>identity.verifyHello(replaced,pin,runtime,nonce,cp),/mismatch/);
  const c=identity.channelCrypto(client.privateKey,sp,hello,"client"),s=identity.channelCrypto(server.privateKey,cp,hello,"server");
  const clear={id:crypto.randomUUID(),method:"primary.queueEnqueue",data:{body:"PRIVATE_MESSAGE"}},frame=c.encode(clear);
  assert(!JSON.stringify(frame).includes("PRIVATE_MESSAGE")&&!JSON.stringify(frame).includes("primary.queueEnqueue"));
  const relayCrypto=identity.channelCrypto(relay.privateKey,cp,hello,"server");
  assert.throws(()=>relayCrypto.decode(frame),/authentication failed/);
  assert.deepEqual(s.decode(frame),clear);
  assert.throws(()=>s.decode(frame),/replayed/);
  const next=c.encode(clear),tampered={...next,ciphertext:(next.ciphertext[0]==="0"?"1":"0")+next.ciphertext.slice(1)};
  assert.throws(()=>s.decode(tampered),/authentication failed/);
  assert.deepEqual(s.decode(next),clear);
  const reply=s.encode({id:clear.id,value:"PRIVATE_REPLY"});
  assert(!JSON.stringify(reply).includes("PRIVATE_REPLY"));
  assert.deepEqual(c.decode(reply),{id:clear.id,value:"PRIVATE_REPLY"});
  assert.throws(()=>c.decode(reply),/replayed/);
  assert(service("server.unpin",endpoint).removed);
  assert.equal(service("server.lookup",endpoint),null);
  assert.deepEqual(service("server.policy",endpoint),{pin:null,required:true});
  assert.throws(()=>service("server.policy",endpoint,{credential:cred}),/credential/);
});

test("known predecessor proof is explicit and exact, default current capability handshake refuses it",()=>{
  const remote=require("../remote-daemon.cjs"),prior=remote.PRIOR_218;
  assert.equal(remote.runtimeFingerprint(prior.manifest),prior.runtime);
  assert.equal(prior.runtime,"2c8358a2e96be21c676d6f10071f10ad4f65b4f21f537a9254d86395008860b2");
  assert.notEqual(remote.runtimeFingerprint(),prior.runtime);
  assert(!prior.capabilities.includes("peer.desktopOffer"));
  const signing=crypto.generateKeyPairSync("ed25519"),client=crypto.generateKeyPairSync("x25519"),server=crypto.generateKeyPairSync("x25519");
  const pub=signing.publicKey.export({format:"pem",type:"spki"}),cp=client.publicKey.export({format:"pem",type:"spki"}),sp=server.publicKey.export({format:"pem",type:"spki"});
  const pin={nodeId:"prior-node",publicKey:pub,fingerprint:identity.fingerprint(pub)};
  const nonce=crypto.randomBytes(32).toString("hex"),hello={protocol:identity.PROTOCOL,nodeId:pin.nodeId,runtime:prior.runtime,
    capabilities:prior.capabilities,clientNonce:nonce,serverNonce:crypto.randomBytes(32).toString("hex"),clientPublicKey:cp,serverPublicKey:sp,daemonReady:true};
  const proof=h=>({hello:h,signature:crypto.sign(null,Buffer.from(JSON.stringify(h)),signing.privateKey).toString("hex")});
  assert.throws(()=>identity.verifyHello(proof(hello),pin,prior.runtime,nonce,cp),/capability mismatch/);
  assert.deepEqual(identity.verifyHello(proof(hello),pin,prior.runtime,nonce,cp,prior.capabilities),hello);
  assert.throws(()=>identity.verifyHello(proof({...hello,capabilities:hello.capabilities.slice(1)}),pin,prior.runtime,nonce,cp,prior.capabilities),/capability mismatch/);
  assert.throws(()=>identity.verifyHello(proof({...hello,runtime:remote.runtimeFingerprint()}),pin,prior.runtime,nonce,cp,prior.capabilities),/capability mismatch/);
});

// The negotiated AEAD hard limit stays exact; client rollover happens before
// touching this boundary, rather than weakening the replay/frame cap.
test("actual directional crypto refuses frame 4097 after 4096 authenticated frames",()=>{
  const cKey=crypto.generateKeyPairSync("x25519"),sKey=crypto.generateKeyPairSync("x25519");
  const cPub=cKey.publicKey.export({format:"pem",type:"spki"}),sPub=sKey.publicKey.export({format:"pem",type:"spki"});
  const hello={clientNonce:crypto.randomBytes(32).toString("hex"),serverNonce:crypto.randomBytes(32).toString("hex"),clientPublicKey:cPub,serverPublicKey:sPub};
  const client=identity.channelCrypto(cKey.privateKey,sPub,hello,"client"),server=identity.channelCrypto(sKey.privateKey,cPub,hello,"server");
  assert.equal(identity.MAX_FRAMES,4096);let lastClient,lastServer;
  for(let i=1;i<=4096;i++){
    const request={i},reply={i,ok:true};lastClient=client.encode(request);lastServer=server.encode(reply);
    assert.equal(lastClient.seq,i);assert.equal(lastServer.seq,i);
    assert.deepEqual(server.decode(lastClient),request);assert.deepEqual(client.decode(lastServer),reply);
  }
  assert.throws(()=>client.encode({i:4097}),/budget exceeded/);
  assert.throws(()=>server.encode({i:4097}),/budget exceeded/);
  assert.throws(()=>server.decode({...lastClient,seq:4097}),/Invalid or replayed/);
  assert.throws(()=>client.decode({...lastServer,seq:4097}),/Invalid or replayed/);
  assert.throws(()=>require("../remote-channel.cjs").createRequester(4097),/frame budget/);
});

test("Enrolled transfer proof is separately signed, exact and never accepted by v1",()=>{
  const signing=crypto.generateKeyPairSync("ed25519"),foreign=crypto.generateKeyPairSync("ed25519"),client=crypto.generateKeyPairSync("x25519"),server=crypto.generateKeyPairSync("x25519");
  const pub=signing.publicKey.export({format:"pem",type:"spki"}),cp=client.publicKey.export({format:"pem",type:"spki"}),sp=server.publicKey.export({format:"pem",type:"spki"});
  const pin={nodeId:crypto.randomUUID(),publicKey:pub,fingerprint:identity.fingerprint(pub)},scope={nodeId:pin.nodeId,runtime:"a".repeat(64),serverFingerprint:pin.fingerprint,generation:"b".repeat(64),epochId:crypto.randomUUID()},nonce=crypto.randomBytes(32).toString("hex");
  const hello={protocol:2,scope:"maintenance-transfer-v2",...scope,capabilities:identity.TRANSFER_CAPABILITIES,clientNonce:nonce,serverNonce:crypto.randomBytes(32).toString("hex"),clientPublicKey:cp,serverPublicKey:sp,daemonReady:true};
  const proof=(h,key=signing.privateKey)=>({hello:h,signature:crypto.sign(null,Buffer.from(JSON.stringify(h)),key).toString("hex")});
  assert.deepEqual(identity.verifyTransferHello(proof(hello),pin,scope,nonce,cp),hello);
  assert.throws(()=>identity.verifyHello(proof(hello),pin,scope.runtime,nonce,cp),/mismatch/);
  assert.throws(()=>identity.verifyTransferHello(proof(hello,foreign.privateKey),pin,scope,nonce,cp),/signature/);
  for(const bad of [{protocol:1},{scope:"ordinary"},{generation:"c".repeat(64)},{epochId:crypto.randomUUID()},{nodeId:crypto.randomUUID()},{serverFingerprint:"f".repeat(64)},{runtime:"d".repeat(64)},{capabilities:identity.CAPABILITIES},{extra:true}]){
    assert.throws(()=>identity.verifyTransferHello(proof({...hello,...bad}),pin,scope,nonce,cp),/mismatch/);
  }
  assert.throws(()=>identity.verifyTransferHello(proof(hello),pin,scope,"0".repeat(64),cp),/mismatch/);
  const data={...scope,payload:{nonce:"e".repeat(64),intentDigest:"f".repeat(64),index:15,offset:1048576,digest:"9".repeat(64),bytes:Buffer.alloc(32768).toString("base64")}};
  const clear={id:crypto.randomUUID(),method:"maintenance.transferChunk",data};
  const len=Buffer.byteLength(JSON.stringify(clear));assert(len<48*1024&&len<identity.MAX_CLEAR);
  const c=identity.channelCrypto(client.privateKey,sp,hello,"client"),s=identity.channelCrypto(server.privateKey,cp,hello,"server");
  const frame=c.encode(clear);assert.deepEqual(s.decode(frame),clear);assert.throws(()=>s.decode(frame),/replayed/);
  console.log("Max transfer fixture clear frame",len,"bytes; encrypted JSON",Buffer.byteLength(JSON.stringify(frame)),"bytes; legacy MAX_CLEAR",identity.MAX_CLEAR);
});

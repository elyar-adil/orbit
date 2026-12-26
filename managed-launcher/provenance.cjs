const c=require("node:crypto");
const SCOPE="uwa-managed-launcher-attest-v1",DOMAIN=Buffer.from("uwa/managed-launcher-attest/v1\0"),MAX=4096,TTL=15000;
const hex64=x=>typeof x==="string"&&/^[0-9a-f]{64}$/.test(x),uuid=x=>typeof x==="string"&&/^[0-9a-f-]{36}$/.test(x),hash=x=>c.createHash("sha256").update(x).digest("hex");
const exact=(o,keys)=>o&&typeof o==="object"&&!Array.isArray(o)&&JSON.stringify(Object.keys(o).sort())===JSON.stringify([...keys].sort());
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b),fail=m=>{throw Error(m)};
function pinnedKey(pin){
if(!exact(pin,["nodeId","publicKey","fingerprint","target","port","created"])||!uuid(pin.nodeId)||!hex64(pin.fingerprint)||typeof pin.publicKey!=="string"||pin.publicKey.length>256||typeof pin.target!=="string"||!pin.target||typeof pin.port!=="string"||!Number.isSafeInteger(pin.created))fail("Independent node pin required");
const k=c.createPublicKey(pin.publicKey);
if(k.asymmetricKeyType!=="ed25519"||hash(k.export({format:"der",type:"spki"}))!==pin.fingerprint)fail("Independent pinned node key mismatch");
return k;
}
const fields=["nodeId","serverFingerprint","launcherProtocol","launcher","inventoryDigest","runtime","generation"];
const challengeFields=["scope",...fields,"clientNonce","expires"];
const proofFields=[...challengeFields,"serverNonce","capabilities","daemonReady","workAdmission","activationSupported"];
function localExpected(approved,pin){
pinnedKey(pin);
if(!exact(approved,["launcherProtocol","launcherDigest","manifest","runtime","generation"])||approved.launcherProtocol!=="uwa-stable-launcher-proof-v1"||!hex64(approved.launcherDigest)||!hex64(approved.runtime)||!hex64(approved.generation)||
!exact(approved.manifest,["launcher.py","lease.cjs","provenance.cjs"])||Object.values(approved.manifest).some(x=>!hex64(x)))fail("Locally approved launcher catalogue and generation required");
const inventoryDigest=hash(JSON.stringify(Object.entries(approved.manifest).sort()));
if(inventoryDigest!==approved.launcherDigest)fail("Trusted launcher manifest digest mismatch");
return {nodeId:pin.nodeId,serverFingerprint:pin.fingerprint,launcherProtocol:approved.launcherProtocol,launcher:approved.launcherDigest,inventoryDigest,runtime:approved.runtime,generation:approved.generation};
}
function canonicalProof(p){
if(!exact(p,proofFields)||p.scope!==SCOPE||!uuid(p.nodeId)||!hex64(p.serverFingerprint)||p.launcherProtocol!=="uwa-stable-launcher-proof-v1"||
![p.launcher,p.inventoryDigest,p.runtime,p.generation,p.clientNonce,p.serverNonce].every(hex64)||p.launcher!==p.inventoryDigest||
!Number.isSafeInteger(p.expires)||!equal(p.capabilities,["managed.proof.status"])||p.daemonReady!==true||p.workAdmission!==false||p.activationSupported!==false)fail("Invalid managed provenance scope");
const bytes=Buffer.from(JSON.stringify(proofFields.map(k=>[k,p[k]])));
if(bytes.length>MAX)fail("Managed provenance frame budget");
return Buffer.concat([DOMAIN,bytes]);
}
function createChallenge(approved,pin,now=Date.now()){
const expected=localExpected(approved,pin),publicKey=pinnedKey(pin),snapshot={...pin};
const written=Object.freeze({scope:SCOPE,...expected,clientNonce:c.randomBytes(32).toString("hex"),expires:now+TTL});
let consumed=false;
return {request:written,verify(message,currentPin,at=Date.now()){
if(consumed)fail("Managed provenance challenge consumed");
consumed=true; // On ANY response, fresh nonce required for retry.
if(!equal(Object.keys(snapshot).sort(),Object.keys(currentPin||{}).sort())||!Object.keys(snapshot).every(k=>snapshot[k]===currentPin[k]))fail("Independent pin changed; reconcile");
if(at<now||at>written.expires||!exact(message,["proof","signature"])||typeof message.signature!=="string"||!/^[0-9a-f]{128}$/.test(message.signature))fail("Invalid or expired managed provenance response");
const p=message.proof,canonical=canonicalProof(p);
if(!challengeFields.every(k=>p[k]===written[k]))fail("Managed provenance expected scope/generation/nonce mismatch");
if(!c.verify(null,canonical,publicKey,Buffer.from(message.signature,"hex")))fail("Managed provenance signature mismatch");
return {verified:true,nodeId:expected.nodeId,launcher:expected.launcher,runtime:expected.runtime,generation:expected.generation,capabilities:["managed.proof.status"],workAdmission:false,activationSupported:false};
}};
}
async function ownerSign(runtimeDir,challenge,manifest,approvedLauncher){
const fs=require("node:fs"),path=require("node:path"),{DatabaseSync}=require("node:sqlite"),service=require(path.join(runtimeDir,"service.cjs")),daemon=require(path.join(runtimeDir,"daemon-client.cjs")),remote=require(path.join(runtimeDir,"remote-daemon.cjs"));
const lease=service.managedProofLease(),runtime=remote.runtimeFingerprint();
if(!lease||!exact(challenge,challengeFields))fail("Actual managed owner lease/challenge required");
const base=path.dirname(runtimeDir),approved={launcherProtocol:"uwa-stable-launcher-proof-v1",launcherDigest:approvedLauncher,manifest,runtime,generation:lease.generation};
const db=new DatabaseSync(path.join(base,"service","state.sqlite"),{readOnly:true});let row;
try{row=db.prepare("SELECT nodeId,publicKey,privateKey FROM server_identity WHERE id=1").get();}finally{db.close();}
if(!row)fail("Owner must explicitly initialize and independently verify node key first");
const pin={nodeId:row.nodeId,publicKey:row.publicKey,fingerprint:hash(c.createPublicKey(row.publicKey).export({format:"der",type:"spki"})),target:"owner",port:"",created:0};
const expected=localExpected(approved,pin),now=Date.now();
if(challenge.scope!==SCOPE||!hex64(challenge.clientNonce)||!Number.isSafeInteger(challenge.expires)||challenge.expires<now||challenge.expires>now+TTL||!fields.every(k=>challenge[k]===expected[k]))fail("Managed provenance challenge mismatch or expired");
const live=async()=>{
const held=service.managedProofLease(),v=await daemon.request("status");
if(!held||held.generation!==lease.generation||remote.runtimeFingerprint()!==runtime||v?.runtime!==runtime||v.generation!==lease.generation||v.managedProof!==true||v.active!==0)fail("Actual live managed proof daemon not exact or idle");
return v.pid;
};
const pid=await live(),dir=path.join(base,"stable-attest-v1"),st=fs.lstatSync(dir);
if(!st.isDirectory()||st.uid!==process.getuid()||(st.mode&0o777)!==0o700)fail("Unsafe managed nonce ledger");
const file=path.join(dir,"nonces.sqlite"),check=()=>{try{const s=fs.lstatSync(file);if(!s.isFile()||s.nlink!==1||s.uid!==process.getuid()||(s.mode&0o777)!==0o600)fail("Unsafe managed nonce file");}catch(e){if(e.code!=="ENOENT")throw e;}};
check();const oldMask=process.umask(0o077);let replay;
try{replay=new DatabaseSync(file);}finally{process.umask(oldMask);}
try{
check();replay.exec("PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS used(nonce TEXT PRIMARY KEY, expires INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS clock(t INTEGER NOT NULL); BEGIN IMMEDIATE");
try{
const stamp=Date.now(),last=replay.prepare("SELECT MAX(t) t FROM clock").get().t;
if(stamp>challenge.expires||challenge.expires>stamp+TTL||last!=null&&stamp<last)fail("Managed provenance clock rollback");
replay.exec("DELETE FROM clock");replay.prepare("INSERT INTO clock VALUES (?)").run(stamp);
replay.prepare("DELETE FROM used WHERE expires<?").run(stamp);
if(replay.prepare("SELECT 1 FROM used WHERE nonce=?").get(challenge.clientNonce))fail("Managed provenance nonce replay");
if(replay.prepare("SELECT COUNT(*) n FROM used").get().n>=256)fail("Managed provenance nonce quota exceeded");
replay.prepare("INSERT INTO used VALUES (?,?)").run(challenge.clientNonce,challenge.expires);replay.exec("COMMIT");
}catch(e){try{replay.exec("ROLLBACK");}catch{}throw e;}
}finally{replay.close();}
if(Date.now()>challenge.expires)fail("Managed provenance challenge expired");
const privateKey=c.createPrivateKey(row.privateKey);
if(hash(c.createPublicKey(privateKey).export({format:"der",type:"spki"}))!==pin.fingerprint)fail("Owner signer key mismatch");
const signed={...challenge,serverNonce:c.randomBytes(32).toString("hex"),capabilities:["managed.proof.status"],daemonReady:true,workAdmission:false,activationSupported:false};
const proof={proof:signed,signature:c.sign(null,canonicalProof(signed),privateKey).toString("hex")};
if(await live()!==pid)fail("Live managed daemon changed during proof");
return proof;
}
module.exports={createChallenge,localExpected,canonicalProof,ownerSign,MAX,TTL};

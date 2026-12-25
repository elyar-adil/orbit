"use strict";
// Isolated SQLite protocol study. This file MUST NOT open Uwa's service DB
// or be imported by a production daemon. No network or provider calls here.
const fs=require("node:fs");
const path=require("node:path");
const {DatabaseSync}=require("node:sqlite");
const {createHash}=require("node:crypto");
const APP_ID=0x5557414d;
const BASENAME="uwa-managed-opencode-isolated.sqlite3";
const digest=v=>createHash("sha256").update(v).digest("hex");
const need=(ok,msg)=>{if(!ok)throw Error(msg);};
const token=v=>typeof v==="string"&&/^[A-Za-z0-9_.:-]{1,200}$/.test(v);
const keySet=["key","scopeJSON","id","fingerprint","text","delivery"];
function same(a,b){return !!a&&!!b&&keySet.every(k=>a[k]===b[k]);}
function binding(raw){
  need(raw&&[raw.nodeID,raw.primaryID,raw.botID,raw.executionGeneration].every(token),"Invalid trusted lane");
  need(typeof raw.scopeJSON==="string"&&raw.scopeJSON.length<=12000,"Invalid scope");
  const tuple=JSON.parse(raw.scopeJSON);
  need(Array.isArray(tuple)&&tuple.length===5&&JSON.stringify(tuple)===raw.scopeJSON,"Noncanonical scope");
  const [origin,version,generation,pid,s]=tuple;
  need(typeof origin==="string"&&/^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/.test(origin)&&
    Number(origin.split(":").at(-1))<=65535&&version==="2.6.7"&&token(generation)&&
    Number.isSafeInteger(pid)&&pid>0&&s&&[s.sessionID,s.projectID,s.accountScope,s.providerID,s.modelID].every(token)&&
    typeof s.root==="string"&&s.root===raw.root&&path.isAbsolute(s.root)&&
    typeof s.variant!=="undefined"&&(s.variant===null||typeof s.variant==="string"),"Invalid owner/provider scope");
  const laneID=digest(JSON.stringify([raw.nodeID,raw.root,raw.botID]));
  const providerSessionKey=digest(JSON.stringify([s.accountScope,s.projectID,s.root,s.sessionID]));
  return {laneID,nodeID:raw.nodeID,primaryID:raw.primaryID,botID:raw.botID,root:raw.root,
    executionGeneration:raw.executionGeneration,scopeJSON:raw.scopeJSON,providerSessionKey};
}
function checkedRecord(r,ctx){
  need(r&&token(r.key)&&r.key.length<=160&&r.scopeJSON===ctx.scopeJSON&&
    typeof r.text==="string"&&!!r.text.trim()&&r.text.length<=100000&&["steer","queue"].includes(r.delivery),"Request scope/intent conflict");
  need(r.id==="msg_"+digest("uwa-opencode:"+r.scopeJSON+":"+r.key)&&
    r.fingerprint===digest(JSON.stringify([r.scopeJSON,r.key,r.text,r.delivery])),"Invalid immutable request fingerprint");
}
function readIdentity(db){
  return db.prepare("PRAGMA application_id").get().application_id===APP_ID&&
    db.prepare("PRAGMA user_version").get().user_version===1;
}
function initializeIsolatedStore(file){
  need(path.isAbsolute(file)&&path.basename(file)===BASENAME,"Explicit isolated study DB filename required");
  // Only create an absent path. Never adopt/migrate an existing DB.
  const fd=fs.openSync(file,"wx",0o600);fs.closeSync(fd);
  const db=new DatabaseSync(file);
  try{
    db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON;
      BEGIN IMMEDIATE;
      PRAGMA application_id=${APP_ID}; PRAGMA user_version=1;
      CREATE TABLE managed_lanes (
        laneID TEXT PRIMARY KEY, nodeID TEXT NOT NULL, primaryID TEXT NOT NULL UNIQUE,
        botID TEXT NOT NULL, root TEXT NOT NULL, executionGeneration TEXT NOT NULL,
        scopeJSON TEXT NOT NULL, providerSessionKey TEXT NOT NULL UNIQUE, UNIQUE(nodeID,root,botID));
      CREATE TABLE managed_requests (
        key TEXT PRIMARY KEY, laneID TEXT NOT NULL REFERENCES managed_lanes(laneID),
        scopeJSON TEXT NOT NULL, id TEXT NOT NULL UNIQUE, fingerprint TEXT NOT NULL,
        text TEXT NOT NULL, delivery TEXT NOT NULL CHECK(delivery IN ('steer','queue')), reservedAt INTEGER NOT NULL);
      CREATE INDEX managed_requests_lane ON managed_requests(laneID);
      CREATE TABLE managed_observations (
        seq INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT NOT NULL REFERENCES managed_requests(key),
        state TEXT NOT NULL CHECK(state IN ('reserved','unknown','admitted','delivered','cancelled')),
        observedAt INTEGER NOT NULL, evidence TEXT NOT NULL);
      CREATE INDEX managed_observations_key ON managed_observations(key,seq);
      CREATE TRIGGER managed_requests_immutable_update BEFORE UPDATE ON managed_requests BEGIN SELECT RAISE(ABORT,'immutable request'); END;
      CREATE TRIGGER managed_requests_immutable_delete BEFORE DELETE ON managed_requests BEGIN SELECT RAISE(ABORT,'immutable request'); END;
      CREATE TRIGGER managed_observations_immutable_update BEFORE UPDATE ON managed_observations BEGIN SELECT RAISE(ABORT,'append-only observation'); END;
      CREATE TRIGGER managed_observations_immutable_delete BEFORE DELETE ON managed_observations BEGIN SELECT RAISE(ABORT,'append-only observation'); END;
      CREATE TRIGGER managed_lanes_immutable_update BEFORE UPDATE ON managed_lanes BEGIN SELECT RAISE(ABORT,'execution release not implemented'); END;
      CREATE TRIGGER managed_lanes_immutable_delete BEFORE DELETE ON managed_lanes BEGIN SELECT RAISE(ABORT,'execution release not implemented'); END;
      COMMIT;`);
  }finally{db.close();}
}
function openIsolatedManagedStore(file){
  need(path.isAbsolute(file)&&path.basename(file)===BASENAME,"Explicit isolated study DB filename required");
  need(fs.lstatSync(file).isFile()&&!fs.lstatSync(file).isSymbolicLink(),"Not an isolated regular DB file");
  const check=new DatabaseSync(file,{readOnly:true});
  try{need(readIdentity(check),"Not an isolated study DB");}finally{check.close();}
  const db=new DatabaseSync(file);
  try{
    need(readIdentity(db),"Not an isolated study DB");
    db.exec("PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA synchronous=FULL");
  }catch(e){db.close();throw e;}
  function tx(fn){
    db.exec("BEGIN IMMEDIATE");
    try{const result=fn();db.exec("COMMIT");return result;}
    catch(e){db.exec("ROLLBACK");throw e;}
  }
  const row=k=>db.prepare("SELECT * FROM managed_requests WHERE key=?").get(k);
  const latest=k=>db.prepare("SELECT state,evidence,seq,observedAt FROM managed_observations WHERE key=? ORDER BY seq DESC LIMIT 1").get(k);
  const asRecord=r=>r?Object.fromEntries(keySet.map(k=>[k,r[k]])):undefined;
  function verify(ctx){
    const actual=db.prepare("SELECT * FROM managed_lanes WHERE laneID=?").get(ctx.laneID);
    need(actual&&Object.keys(ctx).every(k=>ctx[k]===actual[k]),"Stale or conflicting managed execution generation");
  }
  function claim(raw){
    const ctx=binding(raw);
    return tx(()=>{
      const prior=db.prepare("SELECT * FROM managed_lanes WHERE laneID=?").get(ctx.laneID);
      if(prior){verify(ctx);return {created:false,laneID:ctx.laneID};}
      db.prepare("INSERT INTO managed_lanes VALUES(?,?,?,?,?,?,?,?)").run(...Object.values(ctx));
      return {created:true,laneID:ctx.laneID};
    });
  }
  function forLane(raw){
    const ctx=binding(raw);
    const get=async key=>{verify(ctx);const saved=row(key);need(!saved||saved.laneID===ctx.laneID,"Request belongs to another lane");return asRecord(saved);};
    const reserve=async record=>{
      checkedRecord(record,ctx);
      return tx(()=>{
        verify(ctx);
        const prior=row(record.key);
        if(prior){
          need(prior.laneID===ctx.laneID&&same(prior,record),"Request key conflict");
          return {created:false,record:asRecord(prior)};
        }
        const unresolved=db.prepare(`SELECT r.key FROM managed_requests r WHERE r.laneID=? AND
          (SELECT o.state FROM managed_observations o WHERE o.key=r.key ORDER BY o.seq DESC LIMIT 1) IN ('reserved','unknown') LIMIT 1`).get(ctx.laneID);
        need(!unresolved,"Previous managed reservation unresolved");
        const now=Date.now();
        db.prepare("INSERT INTO managed_requests VALUES(?,?,?,?,?,?,?,?)").run(record.key,ctx.laneID,record.scopeJSON,record.id,record.fingerprint,record.text,record.delivery,now);
        db.prepare("INSERT INTO managed_observations(key,state,observedAt,evidence) VALUES(?,?,?,?)").run(record.key,"reserved",now,"atomic-permit");
        return {created:true,record:asRecord(row(record.key))};
      });
    };
    // Trusted transport/coordinator interface; never accept renderer/provider
    // raw data or raw logs. Confirmed observations require the exact request ID.
    function observe(record,result){
      checkedRecord(record,ctx);
      return tx(()=>{
        verify(ctx);
        const saved=row(record.key);
        need(saved&&saved.laneID===ctx.laneID&&same(saved,record),"Observation identity conflict");
        need(result&&result.fallback===false,"Invalid observation");
        const state=result.state==="terminal"&&result.outcome==="cancelled"?"cancelled":result.state;
        need(["unknown","admitted","delivered","cancelled"].includes(state),"Unsupported per-request observation");
        need(state==="unknown"?result.id===undefined||result.id===record.id:result.id===record.id,"Observation message mismatch");
        const previous=latest(record.key);
        need(previous,"Missing reservation");
        // Terminal here means the *inbox item* was cancelled, NOT execution
        // finished. Confirmed delivery likewise says nothing about model end.
        const confirmed=db.prepare("SELECT state FROM managed_observations WHERE key=? AND state IN ('admitted','delivered','cancelled') ORDER BY seq DESC LIMIT 1").get(record.key)?.state;
        // Subsequent uncertainty is an admission barrier even after known
        // delivery; the append-only record preserves all prior facts.
        const allowed={none:["unknown","admitted","delivered","cancelled"],
          admitted:["unknown","admitted","delivered","cancelled"],delivered:["unknown","delivered"],cancelled:["unknown","cancelled"]};
        need(allowed[confirmed??"none"].includes(state),"Conflicting or regressive provider evidence");
        if(previous.state!==state){
          db.prepare("INSERT INTO managed_observations(key,state,observedAt,evidence) VALUES(?,?,?,?)").run(
            record.key,state,Date.now(),state==="unknown"?"transport-uncertain":"exact-inbox-observation");
        }
        return {state,requestID:record.id,executionTerminal:false,fallback:false};
      });
    }
    function status(key){
      verify(ctx);const saved=row(key);
      need(saved&&saved.laneID===ctx.laneID,"No matching request");
      const o=latest(key);
      return {id:saved.id,state:o.state,seq:o.seq,executionTerminal:false,fallback:false};
    }
    function history(key,after=-1){
      verify(ctx);const saved=row(key);
      need(saved&&saved.laneID===ctx.laneID&&Number.isSafeInteger(after)&&after>=-1,"Invalid history scope or cursor");
      return db.prepare("SELECT seq,state,observedAt,evidence FROM managed_observations WHERE key=? AND seq>? ORDER BY seq LIMIT 100").all(key,after);
    }
    return {get,reserve,observe,status,history};
  }
  return {claim,forLane,close:()=>db.close()};
}
module.exports={BASENAME,initializeIsolatedStore,openIsolatedManagedStore};

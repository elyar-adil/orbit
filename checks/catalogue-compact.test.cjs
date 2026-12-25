const t=require("node:test"),a=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),vm=require("node:vm"),c=require("node:crypto"),remote=require("../remote-daemon.cjs"),expected=require("./catalogue-exact-reference.json");
t("Closed compact catalogue reconstructs exact ordered historical descriptors",()=>{
 a.equal(expected.length,6);
 for(const row of expected){
   const actual=remote.knownUpgradeRuntime(row.runtime);a.deepEqual(actual,row);
   a.equal(JSON.stringify(actual),JSON.stringify(row),"exact old proof object order and values");
   a(Object.isFrozen(actual)&&Object.isFrozen(actual.manifest)&&Object.isFrozen(actual.capabilities));
   a.equal(remote.runtimeFingerprint(actual.manifest),row.runtime);
 }
 a.equal(remote.PRIOR_218,remote.knownUpgradeRuntime(expected[0].runtime));
 a.equal(remote.knownUpgradeRuntime("f".repeat(64)),null);
 a.equal(remote.knownUpgradeRuntime(remote.runtimeFingerprint()),null);
});
t("Malformed fixed compact catalogue row fails at module-load reconstruction",()=>{
 const text=fs.readFileSync(path.join(__dirname,"../remote-daemon.cjs"),"utf8");
 const region=text.slice(text.indexOf("const names ="),text.indexOf("function bundle()"));
 const runtimeFingerprint=manifest=>c.createHash("sha256").update(JSON.stringify(Object.entries(manifest).sort())).digest("hex");
 const run=s=>vm.runInNewContext(s,{Buffer,createHash:c.createHash,runtimeFingerprint});
 a.doesNotThrow(()=>run(region));
 // No runtime helper export. Exercise exact static decoder with malformed
 // local source deltas, duplicate/out-of-range/reordered keys and bad hash.
 for(const [replacement,reason] of [
   [region.replace(/\[0,"[A-Za-z0-9_-]{43}"]/,'[0,"bad"]'),/Invalid catalogue digest/],
   [region.replace(/\[1,"[A-Za-z0-9_-]{43}"]/,(s)=>s.replace("[1,","[0,")),/Invalid catalogue file index/],
   [region.replace(/\[0,"[A-Za-z0-9_-]{43}"]/,(s)=>s.replace("[0,","[99,")),/Invalid catalogue file index/],
   [region.replace(/\[0,"[A-Za-z0-9_-]{43}"]/,(s)=>s.replace("[0,","[-1,")),/Invalid catalogue file index/],
   [region.replace(/\[0,"[A-Za-z0-9_-]{43}"],\n/,""),/inventory\/runtime mismatch/],
   [region.replace(/\[0,"[A-Za-z0-9_-]{43}"]/,(s)=>s.replace(/."\]/,'B"]')),/Noncanonical catalogue digest|inventory\/runtime mismatch/],
   [region.replace(/const R0=H\("[A-Za-z0-9_-]{43}"\)/,'const R0=H("AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA")'),/inventory\/runtime mismatch/],
 ]){a.notEqual(replacement,region);a.throws(()=>run(replacement),reason);}
});

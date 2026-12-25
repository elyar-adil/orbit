// Preserve full signed legacy positive test without relaxing the old cap.
// Exact published Preview 22 bytes, independently verified against the
// pinned historical descriptor, plus an explicitly inert fixture edit.
const assert=require("node:assert/strict"),{execFileSync}=require("node:child_process"),{createHash}=require("node:crypto"),path=require("node:path");
const remote=require("../remote-daemon.cjs"),hash=x=>createHash("sha256").update(x).digest("hex");
module.exports=()=>{
  const descriptor=remote.knownUpgradeRuntime("71d2e5dce44d7736054bece4fad85bd33890f5c1f1dc4a38589b846d8153f0c8");
  const files=Object.fromEntries(Object.keys(descriptor.manifest).map(n=>{
    const bytes=execFileSync("git",["show",descriptor.sourceRevision+":"+n],{cwd:path.resolve(__dirname,"..")});
    assert.equal(hash(bytes),descriptor.manifest[n]);return [n,bytes.toString("utf8")];
  }));
  assert(Object.values(files).reduce((n,v)=>n+Buffer.byteLength(v),0)<349*1024);
  return files;
};

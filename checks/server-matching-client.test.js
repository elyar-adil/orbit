import test from "node:test";
import assert from "node:assert/strict";
test("Matching old client is exact signed workspace/pin scoped, fixed URL, and stale clicks are inert",async()=>{
  const {matchingOldClient,openMatchingOldClient}=await import("../ssh-connect.js");
  const remote=await import("../remote-daemon.cjs");
  const p={target:"fixture",port:2222,root:"/repo",serverRequired:true,binding:{nodeId:"node",root:"/repo",repoRoot:"/repo",base:"c".repeat(40),branch:"main"}};
  const pin={nodeId:"node",fingerprint:"a".repeat(64),created:1};
  for(const [version,tag,runtime] of [
    ["2.0.18","v2.0.18-preview.19","2c8358a2e96be21c676d6f10071f10ad4f65b4f21f537a9254d86395008860b2"],
    ["2.0.19","v2.0.19-preview.20","398eaf8ffb9d3d65b7d3b63b3d3c375a90d14a73a2a59e58ab98d24507cb1198"],
    ["2.0.20","v2.0.20-preview.21","d796416730e22bb434c120e93f3ffa8bdcff3a2cb75c1f9bbcba469a4a0aefd8"],
    ["2.0.21","v2.0.21-preview.22","71d2e5dce44d7736054bece4fad85bd33890f5c1f1dc4a38589b846d8153f0c8"],
    ["2.0.22","v2.0.22-preview.23","f7c2a46cee0650611d6114f6ca8f2e1857eb89dc6f748d5d442ad57e0d731150"],
    ["2.0.23","v2.0.23-preview.24","ebfeebec23e3558cf3279ea9f1dd9865469a5de0fe1aef31c6ea633942304c82"]
  ]){
    assert.equal(remote.default.knownUpgradeRuntime(runtime).version,version);
    const o={state:"verified-older",authenticated:true,workspaceVerified:true,version,runtime,nodeId:pin.nodeId,upgradeSupported:false,quiescenceVerified:false,
      proof:{pin:{...pin},target:p.target,port:"2222",root:p.root,binding:{...p.binding}},url:"https://evil.invalid/"};
    const status={state:"degraded",required:true,pin,upgradeObservation:o},url="https://github.com/elyar-adil/uwa/releases/tag/"+tag;
    assert.deepEqual(matchingOldClient(p,status),{version,tag,url});
    const opened=[];const open=(...args)=>opened.push(args);
    assert.equal(openMatchingOldClient(p,status,p,status,open),true);
    assert.deepEqual(opened,[[url,tag]]);
    const altered=[{...status,busy:true},{...status,required:false},{...status,state:"ready"},{...status,previousSelected:true},
      {...status,pin:{...pin,fingerprint:"b".repeat(64)}},{...status,pin:{...pin,created:2}},
      ...[{authenticated:false},{workspaceVerified:false},{runtime:"f".repeat(64)},{version:"2.0.99"},{nodeId:"foreign"},{proof:null}].map(change=>({...status,upgradeObservation:{...o,...change}}))];
    for(const changed of altered)assert.equal(matchingOldClient(p,changed),null);
    for(const changed of [{...p,target:"foreign"},{...p,port:22},{...p,root:"/foreign"},...Object.entries({nodeId:"foreign",root:"/foreign",repoRoot:"/foreign",branch:"other",base:"f".repeat(40)}).map(([k,v])=>({...p,binding:{...p.binding,[k]:v}}))]){
      assert.equal(matchingOldClient(changed,status),null);
      assert.equal(openMatchingOldClient(p,status,changed,status,open),false);
    }
    assert.equal(openMatchingOldClient(p,status,p,{...status},open),false);
    p.binding.base="f".repeat(40);
    assert.equal(openMatchingOldClient(p,status,p,status,open),false);
    p.binding.base="c".repeat(40);
    assert.deepEqual(opened,[[url,tag]]);
  }
});

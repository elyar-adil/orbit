// Local-only actual split proof fixture exercising atomic fresh install and
// bounds. Never a user SSH host. No default enrollment/activation/work.
const test=require("node:test"),a=require("node:assert/strict"),fs=require("node:fs"),os=require("node:os"),path=require("node:path"),c=require("node:crypto"),{spawn}=require("node:child_process");
test("Stable proof exact split bytes and concurrent fresh root NOREPLACE", {skip:process.platform!=="linux",timeout:60000},async t=>{
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-stable-split-race-")),src=path.resolve(__dirname,".."),remote=require("../remote-daemon.cjs"),manifest=remote.runtimeManifest();
  const files=Object.fromEntries(Object.keys(manifest).map(n=>[n,fs.readFileSync(path.join(src,n),"utf8")]));
  const stable=Object.fromEntries(["launcher.py","lease.cjs","provenance.cjs"].map(n=>[n,fs.readFileSync(path.join(src,"managed-launcher",n),"utf8")]));
  const hash=v=>c.createHash("sha256").update(v).digest("hex"),hashes=o=>Object.fromEntries(Object.entries(o).map(([n,v])=>[n,hash(v)])),identity=m=>hash(JSON.stringify(Object.entries(m).sort()));
  const stableManifest=hashes(stable),launcher=identity(stableManifest),genA="a".repeat(64),genB="b".repeat(64);
  const install=(g,more={})=>({method:"managed-proof-install",manifest,stableManifest,launcher,generation:g,files,stable,...more});
  const bootstrap=path.join(src,"managed-launcher","bootstrap.py"),real=process.env.UWA_MANAGED_SPLIT_REAL_SSH,homes={race:path.join(real||temp,"race"),negative:path.join(temp,"negative")};
  if(!real)fs.mkdirSync(homes.race,{mode:0o700});
  fs.mkdirSync(homes.negative,{mode:0o700});
  const call=(home,payload)=>new Promise((resolve,reject)=>{
    let bin="python3",args=[bootstrap];
    if(real&&home===homes.race){
      [bin,args]=require("../backend.cjs").command({target:"race",root:"."},true,["python3","-c",fs.readFileSync(bootstrap,"utf8")],true);
      args[args.indexOf("-tt")]="-T";
    }
    const child=spawn(bin,args,{env:{...process.env,HOME:home},stdio:["pipe","pipe","pipe"]});let out="",err="";
    child.stdout.on("data",x=>out+=x);child.stderr.on("data",x=>err+=x);child.on("error",reject);
    child.on("close",rc=>{try{a.equal(rc,0,err);resolve(JSON.parse(out));}catch(e){reject(e);}});
    child.stdin.on("error",()=>{});child.stdin.end(JSON.stringify(payload));
  });
  t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
  const bad=homes.negative,fail=async(payload,re)=>{const r=await call(bad,payload);a.match(r.error,re);a(!fs.existsSync(path.join(bad,".uwa")));};
  await fail(install(genA,{stable:{...stable,"lease.cjs":stable["lease.cjs"]+"// tamper"}}),/independent manifest/);
  const bigger={...stable,"lease.cjs":"x".repeat(16385)},bigPins=hashes(bigger);
  await fail(install(genA,{stable:bigger,stableManifest:bigPins,launcher:identity(bigPins)}),/independent manifest/);
  const large={...files,"nodes.cjs":files["nodes.cjs"]+"x".repeat(400*1024-Object.values(files).reduce((n,v)=>n+Buffer.byteLength(v),0)+1)},largeM=hashes(large);
  await fail(install(genA,{files:large,manifest:largeM}),/oversized/);
  await fail(install(genA,{stable:{...stable,"extra":"unexpected"}}),/inventory/);
  await fail(install(genA,{launcher:"f".repeat(64)}),/trusted separate launcher identity/);
  const home=homes.race,base=path.join(home,".uwa"),guard=path.join(base,"stable-admission-v1");
  const [one,two]=await Promise.all([call(home,install(genA)),call(home,install(genB))]);
  const wins=[one,two].filter(x=>x.value),loses=[one,two].filter(x=>x.error);
  a.equal(wins.length,1,JSON.stringify([one,two]));a.equal(loses.length,1);a.match(loses[0].error,/absent private Uwa root/);
  const winner=wins[0].value,g=winner.generation;
  const scoped=(method,generation=g)=>({method:"managed-proof-"+method,manifest,stableManifest,launcher,generation});
  try{
    a(winner.managedProof&&winner.launcher===launcher&&winner.installed);
    const marker=fs.readFileSync(path.join(guard,"generation.json"),"utf8"),expected={protocol:"uwa-stable-launcher-proof-v1",launcher,runtime:remote.runtimeFingerprint(),generation:g};
    a.deepEqual(JSON.parse(marker),expected);
    a.deepEqual(fs.readdirSync(home),[".uwa"],"no losing partial candidate left");
    a.equal((await call(home,scoped("status"))).value.pid,winner.pid);
    a.match((await call(home,scoped("status",g===genA?genB:genA))).error,/generation\/runtime mismatch/);
    a.equal(fs.readFileSync(path.join(guard,"generation.json"),"utf8"),marker);
    a.deepEqual(Object.fromEntries(Object.keys(manifest).map(n=>[n,hash(fs.readFileSync(path.join(base,"remote-runtime",n)))])),manifest);
    a.deepEqual(Object.fromEntries(Object.keys(stableManifest).map(n=>[n,hash(fs.readFileSync(path.join(base,"stable-launcher-v1",n)))])),stableManifest);
    a(!fs.existsSync(path.join(base,"active.json"))&&!fs.existsSync(path.join(base,"remote-upgrade.json")));
  }finally{a((await call(home,scoped("stop"))).value?.stopped);}
  console.log("PASS actual "+(real?"real OpenSSH":"local subprocess")+" two concurrent fresh root installers: exact one NOREPLACE winner, no partial loser or overwrite, stable/runtime limits and tamper refused");
});

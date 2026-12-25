"""Actual package.py and stage-tauri.py in disposable copies with inert inputs.
No native installer, user app release, or external SSH host."""
import hashlib,json,os,pathlib,shutil,stat,subprocess,sys,tempfile,zipfile
SRC=pathlib.Path(__file__).resolve().parents[1]
def sha(b):return hashlib.sha256(b).hexdigest()
def run(cmd,cwd,env):
 r=subprocess.run(cmd,cwd=cwd,env=env,text=True,capture_output=True,timeout=90)
 if r.returncode:raise RuntimeError(r.stdout+r.stderr)
 return r
def write(p,b=b"fixture"):
 p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(b)
def files(root):
 return {str(p.relative_to(root)):sha(p.read_bytes()) for p in root.rglob("*") if p.is_file()}
def build_inputs(root):
 # Copy actual source files without node_modules/git/release caches; fake only
 # the expensive Electron/native inputs (not Uwa code/assets).
 shutil.copytree(SRC,root,ignore=shutil.ignore_patterns(".git","node_modules","dist","release","cache","sidecar","__pycache__"))
 write(root/"dist/index.html",b"<html>inert fixture</html>")
 module=root/"node_modules/node-pty"
 for n in ("lib/index.js","package.json","LICENSE","build/Release/pty.node","prebuilds/win32-x64/pty.node"):write(module/n)
 cache=root/"fixture-cache";cache.mkdir()
 ver=json.loads((root/"package.json").read_text())["devDependencies"]["electron"];lines=[]
 for target,exe in (("linux-x64","electron"),("win32-x64","electron.exe")):
  name=f"electron-v{ver}-{target}.zip";p=cache/name
  with zipfile.ZipFile(p,"w") as z:z.writestr(exe,b"inert Electron fixture");z.writestr("resources/default_app.asar",b"inert")
  lines.append(sha(p.read_bytes())+"  "+name)
 (cache/"SHASUMS256.txt").write_text("\n".join(lines)+"\n")
 return cache
def exact_stage(stage,check_modes=False):
 manifest=json.loads((SRC/"managed-launcher/resource-lock.json").read_text())
 root=stage/"managed-launcher"
 assert set(p.name for p in root.iterdir())=={"core-v1","attest-v1","resource-lock.json"}
 assert set(p.name for p in (root/"core-v1").iterdir())=={"bootstrap.py","launcher.py","lease.cjs"}
 assert set(p.name for p in (root/"attest-v1").iterdir())=={"provenance.cjs"}
 for n,e in manifest["core"]["files"].items():assert sha((root/"core-v1"/n).read_bytes())==e["sha256"]
 for n,e in manifest["attestation"]["files"].items():assert sha((root/"attest-v1"/n).read_bytes())==e["sha256"]
 assert sha((root/"core-v1/bootstrap.py").read_bytes())==manifest["transport"]["sha256"]
 assert sha((root/"resource-lock.json").read_bytes())==sha((SRC/"managed-launcher/resource-lock.json").read_bytes())
 assert sha((stage/"managed-resources.cjs").read_bytes())==sha((SRC/"managed-resources.cjs").read_bytes())
 if check_modes and os.name!="nt":
  for directory in (root,root/"core-v1",root/"attest-v1"):assert stat.S_IMODE(directory.stat().st_mode)==0o755
  for f in [stage/"managed-resources.cjs",*(p for p in root.rglob("*") if p.is_file())]:assert stat.S_IMODE(f.stat().st_mode)==0o644
 return files(root)
def staged_explicit(stage,node,work):
 # Actual staged CLI, exact staged loader/asset path, disposable shim only.
 work.mkdir(mode=0o700);home=work/"home";home.mkdir(mode=0o700);bin=work/"bin";bin.mkdir(mode=0o700);record=work/"ssh-record"
 ssh=bin/"ssh";ssh.write_text('#!/bin/sh\nprintf "ssh\\n" >> "$UWA_PACKAGE_FIXTURE_RECORD"\nwhile [ "$#" -gt 1 ]; do shift; done\nexport HOME="$UWA_PACKAGE_FIXTURE_HOME"\nexec sh -c "$1"\n');ssh.chmod(0o700)
 env={**os.environ,"PATH":str(bin)+":"+os.environ["PATH"],"UWA_PACKAGE_FIXTURE_HOME":str(home),"UWA_PACKAGE_FIXTURE_RECORD":str(record),"UWA_STATE_DIR":str(work/"client-state")}
 gen="a"*64
 def call(verb,args=(),deny=False):
  r=subprocess.run([str(node),str(stage/"cli.cjs"),"service","managed-proof-"+verb,"--ssh","fixture","--generation",gen,*args],env=env,text=True,capture_output=True,timeout=25)
  if deny:assert r.returncode!=0,r;return json.loads(r.stdout)["error"]
  assert r.returncode==0,r.stdout+r.stderr;return json.loads(r.stdout)
 if not (stage/"managed-launcher").exists():
  assert "unavailable" in call("install",deny=True);assert not record.exists()
  print("PASS actual default packaged CLI proof unavailable before SSH")
  return
 for rel in ("managed-resources.cjs","managed-launcher/core-v1/bootstrap.py","managed-launcher/core-v1/launcher.py","managed-launcher/attest-v1/provenance.cjs","managed-launcher/resource-lock.json"):
  f=stage/rel;old=f.read_bytes()
  f.write_bytes(old+b"\n# tamper");call("install",deny=True);assert not record.exists();f.write_bytes(old)
  f.unlink();call("install",deny=True);assert not record.exists();f.write_bytes(old)
 print("PASS actual staged CLI missing/tamper loader/bootstrap/core/attest/lock all refused before SSH")
 started=False
 try:
  i=call("install");started=True;assert i["managedProof"] and i["active"]==0
  discovered=call("key")
  js='const {DatabaseSync}=require("node:sqlite"),c=require("node:crypto");const db=new DatabaseSync(process.argv[1],{readOnly:true});const p=db.prepare("SELECT nodeId,publicKey FROM server_identity WHERE id=1").get();db.close();p.fingerprint=c.createHash("sha256").update(c.createPublicKey(p.publicKey).export({type:"spki",format:"der"})).digest("hex");const d=JSON.parse(process.argv[2]);if(p.nodeId!==d.nodeId||p.fingerprint!==d.fingerprint)throw Error("independent fixture public key pin mismatch");require(process.argv[3]).service("server.pin",{...p,target:"fixture"});'
  run([str(node),"-e",js,str(home/".uwa/service/state.sqlite"),json.dumps(discovered),str(stage/"service.cjs")],stage,env)
  proof=call("attest",("--node",discovered["nodeId"]));assert proof["verified"] and proof["launcher"]==i["launcher"] and not proof["workAdmission"] and not proof["activationSupported"]
  print("PASS actual verified staged CLI -> local SSH-command shim signed proof; independent pin no work/switch")
 finally:
  if started:call("stop")
with tempfile.TemporaryDirectory(prefix="uwa-package-actual-stage-") as temp:
 top=pathlib.Path(temp);root=top/"source";cache=build_inputs(root)
 env={**os.environ,"ELECTRON_ZIPS":str(cache)};env.pop("UWA_MANAGED_PROOF_RESOURCES",None)
 # Default actual Linux package script with inert official archive fixture.
 run([sys.executable,"package.py","linux-x64"],root,env)
 out=root/"release/Uwa-linux-x64.zip"
 with zipfile.ZipFile(out) as z:
  assert not any("managed-launcher/" in n or n.endswith("managed-resources.cjs") for n in z.namelist())
  z.extractall(top/"electron-default")
 default=top/"electron-default/Uwa/resources/app"
 run([shutil.which("node"),str(SRC/"checks/managed-staged-resource-smoke.cjs"),str(default),"off"],root,env)
 staged_explicit(default,shutil.which("node"),top/"electron-default-test")
 opt={**env,"UWA_MANAGED_PROOF_RESOURCES":"1"}
 manifests={}
 for target in ("linux-x64","win32-x64"):
  run([sys.executable,"package.py",target],root,opt)
  dest=top/("electron-"+target)
  with zipfile.ZipFile(root/f"release/Uwa-{target}.zip") as z:z.extractall(dest)
  staged=dest/"Uwa/resources/app";manifests["electron-"+target]=exact_stage(staged)
  run([shutil.which("node"),str(SRC/"checks/managed-staged-resource-smoke.cjs"),str(staged),"on"],root,opt)
  if target=="linux-x64":staged_explicit(staged,shutil.which("node"),top/"electron-stage-test")
  print("PASS actual package.py",target,"disposable inert Electron archive resource bytes")
 # Actual Tauri backend stage on current Linux host with local Node.
 run([sys.executable,"checks/stage-tauri.py"],root,env)
 stage=root/"src-tauri/sidecar";assert not (stage/"managed-launcher").exists() and not (stage/"managed-resources.cjs").exists()
 run([shutil.which("node"),str(SRC/"checks/managed-staged-resource-smoke.cjs"),str(stage),"off"],root,env)
 staged_explicit(stage,stage/"node",top/"tauri-default-test")
 run([sys.executable,"checks/stage-tauri.py"],root,opt)
 manifests["tauri-linux-stage"]=exact_stage(stage,check_modes=True)
 run([shutil.which("node"),str(SRC/"checks/managed-staged-resource-smoke.cjs"),str(stage),"on"],root,opt)
 staged_explicit(stage,stage/"node",top/"tauri-stage-test")
 print("PASS actual Tauri stage default/explicit opt-in with exact separate resource bytes")
 # Invalid opt-in or corrupt source must fail actual stage/no release.
 bad={**env,"UWA_MANAGED_PROOF_RESOURCES":"bad"}
 r=subprocess.run([sys.executable,"checks/stage-tauri.py"],cwd=root,env=bad,text=True,capture_output=True);assert r.returncode and "Invalid managed validation package opt-in" in r.stderr
 tamper=root/"managed-launcher/bootstrap.py";old=tamper.read_bytes();tamper.write_bytes(old+b"\n# tamper")
 r=subprocess.run([sys.executable,"checks/stage-tauri.py"],cwd=root,env=opt,text=True,capture_output=True);assert r.returncode and "Pinned client bootstrap mismatch" in r.stderr
 tamper.write_bytes(old)
 print("PASS invalid opt-in and corrupt source fail actual Tauri stage")
 print(json.dumps(manifests,sort_keys=True))
 print("PASS actual disposable Linux/Windows package script plus Tauri stage; no native installer/real Electron runtime/macOS release")

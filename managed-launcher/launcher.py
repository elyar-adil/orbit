"""Stable version-neutral fresh managed CLI/daemon proof; no active pointer or work."""
import fcntl,hashlib,json,os,pathlib,stat,subprocess,sys
RUNTIME_FILES={"backend.cjs","bots.cjs","cli.cjs","daemon.cjs","daemon-client.cjs","delegations.cjs","local.cjs","service.cjs","memory.cjs","peers.cjs","server-identity.cjs","remote-channel.cjs","worker.py","remote-daemon.cjs","remote-bootstrap.py","nodes.cjs"}
RAW=400*1024
def sha(x):return hashlib.sha256(x).hexdigest()
def canonical(x):return json.dumps(x,separators=(",",":"),ensure_ascii=False).encode()
def checked_dir(p):
  s=p.lstat()
  if not stat.S_ISDIR(s.st_mode) or s.st_uid!=os.getuid() or stat.S_IMODE(s.st_mode)!=0o700:raise ValueError("Unsafe stable proof directory")
def open_owned(p):
  f=os.open(p,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
  s=os.fstat(f)
  if not stat.S_ISREG(s.st_mode) or s.st_uid!=os.getuid() or stat.S_IMODE(s.st_mode)!=0o600 or s.st_nlink!=1:
    os.close(f);raise ValueError("Unsafe stable proof file")
  return f
def filebytes(p,cap):
  f=open_owned(p)
  try:
    with os.fdopen(os.dup(f),"rb") as r: b=r.read(cap+1)
    if len(b)>cap or len(b)!=os.fstat(f).st_size:raise ValueError("Bounded stable proof file mismatch")
    return b
  finally:os.close(f)
def verify_runtime(root,expected):
  runtime=root/"remote-runtime";checked_dir(runtime)
  if set(x.name for x in runtime.iterdir())!=RUNTIME_FILES:raise ValueError("Unknown runtime inventory")
  total=0;digests={}
  for n in sorted(RUNTIME_FILES):
    data=filebytes(runtime/n,RAW-total);total+=len(data);digests[n]=sha(data)
  fingerprint=sha(canonical(sorted(digests.items())))
  if fingerprint!=expected:raise ValueError("Runtime digest mismatch")
  return total
def main():
  root_arg,expected_raw,manifest_raw,action,*args=sys.argv[1:]
  if action not in ("install","status","stop","key","attest"):raise ValueError("Unsupported proof action")
  root=pathlib.Path(root_arg);expected=json.loads(expected_raw);manifest=json.loads(manifest_raw)
  stable=root/"stable-launcher-v1";directory=root/"stable-admission-v1"
  checked_dir(root);checked_dir(stable);checked_dir(directory)
  if set(x.name for x in directory.iterdir())!={"admission.lock","generation.json"}:raise ValueError("Unknown admission inventory")
  if filebytes(directory/"generation.json",4096)!=canonical(expected):raise ValueError("Stable generation/runtime mismatch")
  lock=open_owned(directory/"admission.lock")
  try:
    if os.fstat(lock).st_size!=0:raise ValueError("Invalid stable admission lock")
    fcntl.flock(lock,fcntl.LOCK_SH|fcntl.LOCK_NB)
    if filebytes(directory/"generation.json",4096)!=canonical(expected):raise ValueError("Stable generation changed")
    verify_runtime(root,expected["runtime"])
    env={k:v for k,v in os.environ.items() if k not in ("UWA_STATE_DIR","UWA_BOT_TOKEN","ELECTRON_RUN_AS_NODE","NODE_OPTIONS","UWA_EXPECTED_NODE","UWA_EXPECTED_RUNTIME","UWA_MANAGED_PROOF_GENERATION","UWA_MANAGED_PROOF_FD")}
    env.update(UWA_EXPECTED_RUNTIME=expected["runtime"],UWA_MANAGED_PROOF_GENERATION=expected["generation"],UWA_MANAGED_PROOF_FD=str(lock))
    if action=="attest":
      if len(args)!=1 or len(args[0].encode("utf8"))>4096:raise ValueError("Bounded managed challenge required")
      source=filebytes(stable/"provenance.cjs",16*1024)
      if sha(source)!=manifest["provenance.cjs"]:raise ValueError("Stable provenance digest mismatch")
      script=source.decode("utf8")+"\nmodule.exports.ownerSign(process.argv[1],JSON.parse(process.argv[2]),JSON.parse(process.argv[3]),process.argv[4]).then(x=>console.log(JSON.stringify(x))).catch(e=>{console.log(JSON.stringify({error:e.message}));process.exitCode=1});"
      result=subprocess.run(["node","-e",script,str(root/"remote-runtime"),args[0],manifest_raw,expected["launcher"]],pass_fds=(lock,),env=env,text=True,capture_output=True,timeout=20)
      reply=json.loads(result.stdout)
      if result.returncode:raise ValueError(reply.get("error","Managed owner proof failed"))
      print(json.dumps(reply));return
    if args:raise ValueError("Unexpected managed proof arguments")
    args={"install":["service","start"],"status":["service","status"],"stop":["service","stop"],"key":["server","key"]}[action]
    result=subprocess.run(["node",str(root/"remote-runtime"/"cli.cjs"),*args],pass_fds=(lock,),env=env,text=True,capture_output=True,timeout=20)
    response=json.loads(result.stdout)
    if result.returncode:raise ValueError(response.get("error","Managed proof owner command failed"))
    print(json.dumps({**response,"managedProof":True,"launcher":expected["launcher"],"generation":expected["generation"],"runtime":expected["runtime"],"installed":action=="install"}))
  finally:os.close(lock)
if __name__=="__main__":main()

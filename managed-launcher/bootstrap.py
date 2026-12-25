"""Explicit fresh managed proof delivery; no automatic conversion or switch."""
import ctypes,hashlib,json,os,pathlib,re,shutil,stat,subprocess,sys,tempfile
NAMES={"launcher.py","lease.cjs","provenance.cjs"}
RAW_MAX=16*1024
JSON_MAX=32*1024
HEX64=re.compile(r"[0-9a-f]{64}")
RUNTIME_FILES={"backend.cjs","bots.cjs","cli.cjs","daemon.cjs","daemon-client.cjs","delegations.cjs","local.cjs","service.cjs","memory.cjs","peers.cjs","server-identity.cjs","remote-channel.cjs","worker.py","remote-daemon.cjs","remote-bootstrap.py","nodes.cjs"}
RUNTIME_MAX=400*1024
INSTALL_JSON_MAX=2*1024*1024
def digest(x):return hashlib.sha256(x).hexdigest()
def canonical(x):return json.dumps(x,separators=(",",":"),ensure_ascii=False).encode()
def strict_json(raw):
    def unique(pairs):
        out={}
        for key,value in pairs:
            if key in out:raise ValueError("Duplicate JSON field")
            out[key]=value
        return out
    return json.loads(raw, object_pairs_hook=unique)
def identity(manifest):
    if type(manifest)!=dict or set(manifest)!=NAMES or not all(type(v)==str and HEX64.fullmatch(v) for v in manifest.values()):
        raise ValueError("Exact separately pinned launcher manifest required")
    return digest(canonical(sorted(manifest.items())))
def ownedpath(p,mode,directory=False):
    s=p.lstat()
    if (not (stat.S_ISDIR(s.st_mode) if directory else stat.S_ISREG(s.st_mode))
        or s.st_uid!=os.getuid() or stat.S_IMODE(s.st_mode)!=mode or (not directory and s.st_nlink!=1)):
        raise ValueError("Unsafe stable proof owner path")
    return s
def read(p,cap):
    s=ownedpath(p,0o600)
    fd=os.open(p,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
    try:
        f=os.fstat(fd)
        if (f.st_dev,f.st_ino)!=(s.st_dev,s.st_ino) or f.st_size>cap:raise ValueError("Stable proof file changed or oversized")
        with os.fdopen(os.dup(fd),"rb") as r: data=r.read(cap+1)
        if len(data)>cap or len(data)!=f.st_size:raise ValueError("Stable proof read mismatch")
        return data
    finally:os.close(fd)
def write(p,data):
    with os.fdopen(os.open(p,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600),"wb") as f:
        f.write(data);f.flush();os.fsync(f.fileno())
def sync(p):
    fd=os.open(p,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
    try:os.fsync(fd)
    finally:os.close(fd)
def install(root,expected,manifest,q):
    """Explicit fresh absent root, separately bounded stable inventory."""
    if type(q["stable"])!=dict or set(q["stable"])!=NAMES or len(canonical(q["stable"]))>JSON_MAX:raise ValueError("Stable launcher delivery JSON/inventory too large")
    files={name:text.encode("utf-8") for name,text in q["stable"].items() if type(text)==str}
    if set(files)!=NAMES or sum(map(len,files.values()))>RAW_MAX or any(digest(raw)!=manifest[n] for n,raw in files.items()):
        raise ValueError("Stable proof delivery bytes do not match independent manifest")
    runtime_manifest=q["manifest"];runtime_files=q["files"]
    if type(runtime_files)!=dict or set(runtime_files)!=RUNTIME_FILES or not all(type(v)==str for v in runtime_files.values()):
        raise ValueError("Exact runtime inventory required")
    if sum(len(v.encode("utf8")) for v in runtime_files.values())>RUNTIME_MAX or any(digest(v.encode("utf8"))!=runtime_manifest[n] for n,v in runtime_files.items()):
        raise ValueError("Runtime proof delivery mismatch or oversized")
    # Construct an isolated unpublished proof root, then publish only to
    # an actually absent .uwa. Concurrent ordinary creation is never replaced.
    if root.exists() or root.is_symlink():raise ValueError("Managed proof install requires absent private Uwa root; no conversion")
    temp=pathlib.Path(tempfile.mkdtemp(prefix=".uwa-stable-proof-",dir=root.parent))
    try:
        stable=temp/"stable-launcher-v1";stable.mkdir(mode=0o700)
        admission=temp/"stable-admission-v1";admission.mkdir(mode=0o700)
        attest=temp/"stable-attest-v1";attest.mkdir(mode=0o700)
        for n,b in files.items():write(stable/n,b)
        write(admission/"admission.lock",b"")
        write(admission/"generation.json",canonical(expected))
        runtime=temp/"remote-runtime";runtime.mkdir(mode=0o700)
        for n,data in runtime_files.items():write(runtime/n,data.encode("utf8"))
        for p in (stable,admission,attest,runtime,temp):sync(p)
        libc=ctypes.CDLL(None,use_errno=True)
        rename=libc.renameat2
        rename.argtypes=[ctypes.c_int,ctypes.c_char_p,ctypes.c_int,ctypes.c_char_p,ctypes.c_uint];rename.restype=ctypes.c_int
        if rename(-100,os.fsencode(temp),-100,os.fsencode(root),1)!=0:
            errno=ctypes.get_errno();raise ValueError("Managed proof install requires absent private Uwa root; no conversion" if errno==17 else f"Fresh stable proof root publication failed: {errno}")
        sync(root.parent)
    finally:
        if temp.exists():shutil.rmtree(temp)
def inspect(root,expected,manifest,action,challenge=None):
    ownedpath(root,0o700,True)
    stable=root/"stable-launcher-v1";ownedpath(stable,0o700,True)
    if set(x.name for x in stable.iterdir())!=NAMES:raise ValueError("Unknown stable launcher inventory")
    b={name:read(stable/name,RAW_MAX) for name in NAMES}
    if sum(map(len,b.values()))>RAW_MAX or any(digest(v)!=manifest[n] for n,v in b.items()):
        raise ValueError("Stable launcher hash mismatch")
    # Execute ONLY already verified launcher source from bytes, not a path
    # re-read. The stable launcher invokes only guarded installed CLI/daemon.
    result=subprocess.run([sys.executable,"-c",b["launcher.py"].decode("utf8"),str(root),canonical(expected).decode(),canonical(manifest).decode(),action,*([canonical(challenge).decode()] if action=="attest" else [])],
        text=True,capture_output=True,timeout=25)
    if result.returncode:raise ValueError(result.stderr)
    return json.loads(result.stdout)
def main():
    if sys.platform!="linux":raise ValueError("Linux stable proof only")
    raw=sys.stdin.buffer.read(INSTALL_JSON_MAX+1)
    if len(raw)>INSTALL_JSON_MAX:raise ValueError("Managed proof exceeds bounded install")
    q=strict_json(raw);method=q["method"]
    if method not in ("managed-proof-install","managed-proof-status","managed-proof-stop","managed-proof-key","managed-proof-attest"):raise ValueError("Unsupported proof operation")
    action=method.removeprefix("managed-proof-")
    fields={"method","manifest","stableManifest","launcher","generation"}|({"stable","files"} if action=="install" else {"challenge"} if action=="attest" else set())
    if set(q)!=fields:raise ValueError("Unknown managed proof request fields")
    manifest=q["stableManifest"];runtime=q["manifest"]
    if (type(runtime)!=dict or set(runtime)!=RUNTIME_FILES or not all(type(v)==str and HEX64.fullmatch(v) for v in runtime.values()) or
        type(q["launcher"])!=str or q["launcher"]!=identity(manifest) or not isinstance(q["generation"],str) or not HEX64.fullmatch(q["generation"])):
        raise ValueError("Exact trusted separate launcher identity and generation required")
    expected={"protocol":"uwa-stable-launcher-proof-v1","launcher":q["launcher"],"runtime":digest(canonical(sorted(runtime.items()))),"generation":q["generation"]}
    root=pathlib.Path.home()/".uwa"
    if action=="install":install(root,expected,manifest,q)
    if action=="attest" and (len(raw)>4096 or len(canonical(q["challenge"]))>4096):raise ValueError("Bounded managed challenge required")
    return inspect(root,expected,manifest,action,q.get("challenge"))
if __name__=="__main__":
    try:print(json.dumps({"value":main()}))
    except Exception as e:print(json.dumps({"error":str(e)}))

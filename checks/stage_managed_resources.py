"""Disposable staging prototype, not package.py or Tauri product integration."""
import hashlib,json,os,pathlib,stat,sys,tempfile
LOCK_SHA="6019454f2515e3ddc192ea15b163b477cc98adfe3bad920ee1354d2e7781df46"
CORE={"launcher.py","lease.cjs"}
ATTEST={"provenance.cjs"}
ROOT_FILES={"bootstrap.py","resource-lock.json"}
LOCK_NAME="resource-lock.json"
def sha(b):return hashlib.sha256(b).hexdigest()
def canonical(o):return json.dumps(o,separators=(",",":"),ensure_ascii=False).encode("utf8")
def strict_json(raw):
    def hook(pairs):
        out={}
        for k,v in pairs:
            if k in out:raise ValueError("Duplicate resource field")
            out[k]=v
        return out
    return json.loads(raw,object_pairs_hook=hook)
def read(p,cap):
    s=p.lstat()
    if not stat.S_ISREG(s.st_mode) or s.st_nlink!=1 or s.st_size>cap:raise ValueError("Unsafe or oversized resource file")
    fd=os.open(p,os.O_RDONLY|getattr(os,"O_NOFOLLOW",0)|getattr(os,"O_NONBLOCK",0))
    try:
        held=os.fstat(fd)
        if (held.st_dev,held.st_ino)!=(s.st_dev,s.st_ino):raise ValueError("Resource identity changed")
        with os.fdopen(os.dup(fd),"rb") as stream:b=stream.read(cap+1)
        if len(b)!=held.st_size or len(b)>cap:raise ValueError("Bounded resource length mismatch")
        return b
    finally:os.close(fd)
def exact_dir(p,names):
    s=p.lstat()
    if not stat.S_ISDIR(s.st_mode) or p.is_symlink() or {x.name for x in p.iterdir()}!=names:raise ValueError("Unknown or missing resource inventory")
def lock_bytes(path):
    b=read(path,8192)
    if sha(b)!=LOCK_SHA:raise ValueError("Independent reviewed resource lock digest mismatch")
    m=strict_json(b)
    if set(m)!={"format","status","sourceRevision","sourceTree","core","attestation","transport","combinedProofOnlyDigest"} or m["format"]!="uwa-managed-client-proof-resources-v1" or m["status"]!="validation-only":raise ValueError("Invalid locked resource format")
    if set(m["core"]["files"])!=CORE or set(m["attestation"]["files"])!=ATTEST or m["transport"]["file"]!="bootstrap.py":raise ValueError("Wrong locked resource scope")
    if m["core"]["rawMax"]!=16384 or m["core"]["jsonMax"]!=32768 or m["attestation"]["rawMax"]!=12288 or m["attestation"]["jsonMax"]!=24576 or m["transport"]["argvMax"]!=131072:raise ValueError("Resource cap policy changed")
    return b,m
def verify_group(files,locked):
    if set(files)!=set(locked["files"]):raise ValueError("Invalid package inventory")
    if sum(map(len,files.values()))>locked["rawMax"]:raise ValueError("Package raw cap exceeded")
    if len(canonical({n:b.decode("utf8") for n,b in files.items()}))>locked["jsonMax"]:raise ValueError("Package encoded cap exceeded")
    for n,b in files.items():
        if {"size":len(b),"sha256":sha(b)}!=locked["files"][n]:raise ValueError("Pinned resource bytes do not match")
    digest=sha(canonical(sorted((n,sha(b)) for n,b in files.items())))
    if digest!=locked["digest"]:raise ValueError("Pinned package aggregate mismatch")
    return digest
def verifyTransport(b,m):
    if len(b)>=m["argvMax"] or len(b)!=m["size"] or sha(b)!=m["sha256"]:raise ValueError("Pinned client bootstrap mismatch")
def groups(source,m):
    exact_dir(source,CORE|ATTEST|ROOT_FILES)
    core={n:read(source/n,16384) for n in CORE};attest={n:read(source/n,12288) for n in ATTEST};boot=read(source/"bootstrap.py",131072)
    verify_group(core,m["core"]);verify_group(attest,m["attestation"]);verifyTransport(boot,m["transport"])
    return core,attest,boot
def write(p,b):
    f=os.open(p,os.O_WRONLY|os.O_CREAT|os.O_EXCL|getattr(os,"O_NOFOLLOW",0),0o644)
    with os.fdopen(f,"wb") as out:
        out.write(b);out.flush();os.fsync(out.fileno())
        if os.name!="nt":os.fchmod(out.fileno(),0o644)
def stage(source,lock,dest):
    raw,m=lock_bytes(lock);core,attest,boot=groups(source,m)
    # Prototype staging root is explicitly disposable; refuse replacing it.
    dest.mkdir(mode=0o755)
    c=dest/"core-v1";c.mkdir(mode=0o755);a=dest/"attest-v1";a.mkdir(mode=0o755)
    if os.name!="nt":
        for directory in (dest,c,a):directory.chmod(0o755)
    write(dest/LOCK_NAME,raw)
    write(c/"bootstrap.py",boot)
    for n,b in core.items():write(c/n,b)
    for n,b in attest.items():write(a/n,b)
    return verify(dest)
def verify(dest,scope="attestation"):
    exact_dir(dest,{LOCK_NAME,"core-v1","attest-v1"})
    _,m=lock_bytes(dest/LOCK_NAME)
    c=dest/"core-v1";a=dest/"attest-v1"
    exact_dir(c,CORE|{"bootstrap.py"});exact_dir(a,ATTEST)
    core={n:read(c/n,16384) for n in CORE};attest={n:read(a/n,12288) for n in ATTEST};boot=read(c/"bootstrap.py",131072)
    core_id=verify_group(core,m["core"]);attest_id=verify_group(attest,m["attestation"]);verifyTransport(boot,m["transport"])
    combined=sha(canonical(sorted((n,sha(b)) for n,b in {**core,**attest}.items())))
    if combined!=m["combinedProofOnlyDigest"]:raise ValueError("Combined proof-only pin mismatch")
    if scope!="attestation":raise ValueError("Unsupported staged proof scope")
    return {"trusted":True,"core":core_id,"attestation":attest_id,"combinedProofOnly":combined,"bootstrap":sha(boot),"coreRaw":sum(map(len,core.values())),"attestationRaw":sum(map(len,attest.values())),"files":{**core,**attest,"bootstrap.py":boot}}
def load_before_ssh(dest,callback):
    # No SSH callback until both manifests, source bootstrap and all bytes
    # have passed independently pinned local verification.
    return callback(verify(dest))

LOADER_SHA="1906413757330cdc17573bcb8ba70ee17b4c34313a26c0912235b0a963f0d979"
def stage_optional_managed_resources(source_root,destination):
    # Validation-only explicit opt-in; production/default never carries
    # experimental feature files or client loader.
    mode=os.environ.get("UWA_MANAGED_PROOF_RESOURCES","")
    if mode=="":return False
    if mode!="1":raise ValueError("Invalid managed validation package opt-in")
    source=source_root/"managed-launcher"
    loader=read(source_root/"managed-resources.cjs",16384)
    if sha(loader)!=LOADER_SHA:raise ValueError("Pinned managed client loader mismatch")
    stage(source,source/"resource-lock.json",destination/"managed-launcher")
    write(destination/"managed-resources.cjs",loader)
    return True

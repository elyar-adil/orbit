"""Exact prior public Windows installer runtime, extracted without execution.
Only fixed public assets and exact SHA256 are allowed. No network writes,
normalization, package installation, fallback or remote state access.
"""
import argparse
import hashlib
import json
import pathlib
import subprocess
import tarfile
import tempfile

NAMES=("backend.cjs","bots.cjs","cli.cjs","daemon.cjs","daemon-client.cjs","delegations.cjs","local.cjs","service.cjs","memory.cjs","peers.cjs","server-identity.cjs","remote-channel.cjs","worker.py","remote-daemon.cjs","remote-bootstrap.py","nodes.cjs")
REVISION="0548c67d69b4138b20a7b9ae8c3188d16c09b24a"
RELEASE="https://github.com/elyar-adil/uwa/releases/download/v2.0.23-preview.24/Uwa_2.0.23_x64-setup.exe"
INSTALLER_SHA="87777ae9203cf64b3a9d4f57228c29304fed9dfa02f477470bd00e3fcc523575"
EXTRACTOR="https://github.com/ip7z/7zip/releases/download/26.06/7z2606-linux-x64.tar.xz"
EXTRACTOR_SHA="2b539cf067b2ad48e1baa5093dbaa8818b73542d1222a0ffde9dc5f2922ea62e"
CANONICAL_RUNTIME="ebfeebec23e3558cf3279ea9f1dd9865469a5de0fe1aef31c6ea633942304c82"
WINDOWS_RUNTIME="2cd24b88b409b0b60dc366d7e6792d7823899a4bcc952020dd702a150ebc4511"
sha=lambda data: hashlib.sha256(data).hexdigest()
def fetch(url,sha256,output,supplied):
    if supplied:
        output=pathlib.Path(supplied).resolve()
    else:
        subprocess.run(["curl","--fail","--location","--silent","--show-error","--proto","=https","--proto-redir","=https","--max-time","120",url,"--output",str(output)],check=True)
    if sha(output.read_bytes())!=sha256:raise ValueError("Exact published package/extractor digest mismatch")
    return output
def runtime(manifest):
    return sha(json.dumps(sorted(manifest.items()),separators=(",",":")).encode())
def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--output",required=True,type=pathlib.Path)
    parser.add_argument("--installer")
    parser.add_argument("--extractor")
    parser.add_argument("--local-exact-tree",action="store_true",help="Only for isolated local validation with the same exact published Git tree object")
    args=parser.parse_args()
    repo=pathlib.Path(__file__).resolve().parents[1]
    revision="2f5761cfc4969f2e662280e777d7691820eb1db1" if args.local_exact_tree else REVISION
    # Hosted Main always uses the actual published commit. The explicit
    # local-only option accepts exactly the same reviewed immutable tree object.
    with tempfile.TemporaryDirectory(prefix="uwa-exact-public-p24-") as d:
        tmp=pathlib.Path(d)
        installer=fetch(RELEASE,INSTALLER_SHA,tmp/"setup.exe",args.installer)
        archive=fetch(EXTRACTOR,EXTRACTOR_SHA,tmp/"7z.tar.xz",args.extractor)
        exe=tmp/"7zz"
        with tarfile.open(archive,"r:xz") as t:
            member=t.getmember("7zz")
            if not member.isfile() or member.size>8*1024*1024:raise ValueError("Unexpected extractor package")
            exe.write_bytes(t.extractfile(member).read());exe.chmod(0o700)
        windows={};canonical={}
        args.output.mkdir(mode=0o700)
        for name in NAMES:
            actual=subprocess.check_output([str(exe),"e","-so",str(installer),"sidecar/"+name])
            original=subprocess.check_output(["git","-C",str(repo),"show",revision+":"+name])
            if not actual or actual==original or actual.replace(b"\r\n",b"\n")!=original:
                raise ValueError("Published variant no longer matches exact independently verified evidence")
            windows[name]=sha(actual);canonical[name]=sha(original)
            output=args.output/name;output.write_bytes(actual);output.chmod(0o600)
        if runtime(windows)!=WINDOWS_RUNTIME or runtime(canonical)!=CANONICAL_RUNTIME:
            raise ValueError("Exact published runtime identity mismatch")
        print("PASS actual public P24 Windows installer SHA and official extractor SHA; all 16 exact CRLF sidecar files vs published canonical Git",WINDOWS_RUNTIME)
if __name__=="__main__":main()

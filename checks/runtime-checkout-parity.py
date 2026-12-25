"""Fail closed on source checkout or staged Uwa runtime byte drift.
No rewriting or runtime normalization: the actual 16 bundled files must
match exact Git blob bytes on every packaging OS before artifact upload.
Run from an exact committed CI checkout after checks/stage-tauri.py.
"""
import hashlib
import pathlib
import subprocess

ROOT=pathlib.Path(__file__).resolve().parents[1]
NAMES=("backend.cjs","bots.cjs","cli.cjs","daemon.cjs","daemon-client.cjs","delegations.cjs","local.cjs","service.cjs","memory.cjs","peers.cjs","server-identity.cjs","remote-channel.cjs","worker.py","remote-daemon.cjs","remote-bootstrap.py","nodes.cjs")
def git(*args):
    return subprocess.check_output(["git","-C",str(ROOT),*args])
def main():
    for name in NAMES:
        if not git("check-attr","eol","--",name).strip().endswith(b": eol: lf"):
            raise ValueError("Fixed runtime LF checkout rule missing: "+name)
        expected=git("show","HEAD:"+name)
        for file in (ROOT/name,ROOT/"src-tauri/sidecar"/name):
            if file.is_symlink() or not file.is_file() or file.read_bytes()!=expected:
                raise ValueError("Exact checkout/staged runtime differs from Git blob: "+str(file.relative_to(ROOT)))
        print(name,hashlib.sha256(expected).hexdigest())
    print("PASS exact Git checkout and staged 16 runtime file bytes")
if __name__=="__main__":main()

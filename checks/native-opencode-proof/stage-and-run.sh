#!/usr/bin/env bash
# Exact validation branch hosted proof only. Do not call in production workflows or on a user machine.
set -euo pipefail
umask 077
[[ "${RUNNER_OS:-}" == Linux && "${GITHUB_ACTIONS:-}" == true && "${RUNNER_ENVIRONMENT:-}" == github-hosted ]]
[[ "${GITHUB_EVENT_NAME:-}" == push && "${GITHUB_REF:-}" == refs/heads/validation/uwa-native-steer-proof ]]
[[ "$(uname -m)" == x86_64 && "$(node -p 'process.versions.node.split(".")[0]')" == 24 ]]
command -v sudo unshare bwrap ip setpriv curl python3 >/dev/null
sudo -n true
here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
repo="$(cd "$here/../.." && pwd)"
stage="$(mktemp -d "${RUNNER_TEMP:?}/uwa-native-proof.XXXXXXXX")"
cleanup(){ sudo -n rm -rf -- "$stage"; }
trap cleanup EXIT
mkdir -m 0755 "$stage/in"
mkdir -m 0700 "$stage/work"
base=https://github.com/anomalyco/opencode/releases/download/v2.6.7
archive=opencode-linux-x64.tar.gz
sums=142712108dee1656fab04c27aa0aa8602b70a017d12125b7392b04d5f6398ff6
expected=528ca8f31e1260ac12e3a1898227637fec5254fd0286f0b56dbe740b8ba87217
# Download is outside the sandbox; no executable runs here.
curl --proto '=https' --proto-redir '=https' --tlsv1.2 --fail --silent --show-error --location --max-time 180 --retry 2 "$base/SHA256SUMS" -o "$stage/SHA256SUMS"
printf '%s  %s\n' "$sums" "$stage/SHA256SUMS" | sha256sum --check --status
python3 - "$stage/SHA256SUMS" "$archive" "$expected" <<'PY'
import sys
p,name,digest=sys.argv[1:]
matches=[line.split() for line in open(p,encoding='ascii') if len(line.split())==2 and line.split()[1].lstrip('*')==name]
assert len(matches)==1 and matches[0][0]==digest, "Official checksum entry mismatch"
PY
curl --proto '=https' --proto-redir '=https' --tlsv1.2 --fail --silent --show-error --location --max-time 240 --retry 2 "$base/$archive" -o "$stage/$archive"
[[ "$(stat -c %s "$stage/$archive")" == 129773307 ]]
printf '%s  %s\n' "$expected" "$stage/$archive" | sha256sum --check --status
mkdir "$stage/in/native"
# Reject links, devices, absolute/parent paths, duplicate normalized names,
# oversized archives and path ambiguity. Extract only verified normal files.
native_rel="$(python3 - "$stage/$archive" "$stage/in/native" <<'PY'
import os, pathlib, re, sys, tarfile
archive,dest=sys.argv[1:]
with tarfile.open(archive,'r:gz') as tar:
    members=[]; seen=set(); total=0; binaries=[]
    for m in tar:
        p=pathlib.PurePosixPath(m.name)
        assert not p.is_absolute() and '..' not in p.parts and not '\\' in m.name
        if str(p)=='.':
            assert m.isdir()
            continue
        assert re.fullmatch(r'[A-Za-z0-9._/-]+',str(p)) and str(p) not in seen
        assert m.isdir() or m.isreg(), "Archive links/devices/special files forbidden"
        seen.add(str(p)); total+=m.size
        assert len(seen)<=4096 and total<=1024*1024*1024
        members.append(m)
        if m.isreg() and p.name=='opencode':
            assert m.mode & 0o111
            binaries.append(str(p))
    assert len(binaries)==1, "Exactly one native binary required"
    tar.extractall(dest,members=members,filter='data')
    print(binaries[0])
PY
)"
# Only synthetic source and verified native files enter the mount sandbox.
cp -p -- "$(readlink -f "$(command -v node)")" "$stage/in/node"
cp -- "$repo/opencode-managed.cjs" "$repo/opencode-managed-journal.cjs" "$here/native-proof.cjs" "$here/namespace-run.sh" "$stage/in/"
chmod -R a+rX "$stage/in"
sudo -n chown 65534:65534 "$stage/work"
# Only namespace process sees the archive. No fallback if unshare fails.
host_netns="$(readlink /proc/self/ns/net)"
sudo -n env -i PATH=/usr/sbin:/usr/bin:/sbin:/bin \
  timeout --signal=TERM --kill-after=5s 240s unshare --net --mount --pid --fork --mount-proc --kill-child=SIGKILL \
  /usr/bin/bash "$stage/in/namespace-run.sh" "$stage" "$native_rel" "$host_netns"

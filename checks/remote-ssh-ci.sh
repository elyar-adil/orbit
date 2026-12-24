#!/usr/bin/env bash
# Real unprivileged OpenSSH integration test, using a disposable HOME and keys.
# Does not alter system SSH configuration, user credentials or any real project.
set -euo pipefail
cd "$(dirname "$0")/.."
# OpenSSH StrictModes rejects authorized_keys below world-writable /tmp
# on hosted Ubuntu. Keep fixture keys under the runner-owned temp directory.
temp=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/uwa-ssh.XXXXXX")
pid=
cleanup() {
  if [[ -f "$temp/client" ]]; then
    UWA_SSH_CONFIG="$temp/client" node cli.cjs service stop --ssh uwa-ci >/dev/null 2>&1 || true
  fi
  if [[ -n "$pid" ]]; then kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; fi
  rm -rf "$temp"
}
trap cleanup EXIT
mkdir -m 700 "$temp/home" "$temp/bin"
ln -s "$(command -v node)" "$temp/bin/node"
printf 'export PATH=%q:$PATH\n' "$temp/bin" > "$temp/home/.profile"
ssh-keygen -q -t ed25519 -N '' -f "$temp/client-key"
ssh-keygen -q -t ed25519 -N '' -f "$temp/host-key"
ssh-keygen -q -t ed25519 -N '' -f "$temp/wrong-key"
cp "$temp/client-key.pub" "$temp/authorized"
chmod 600 "$temp/authorized"
cat > "$temp/force" <<EOF
#!/bin/sh
export HOME='$temp/home'
exec sh -c "\$SSH_ORIGINAL_COMMAND"
EOF
chmod 700 "$temp/force"
port=$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1]); s.close()')
cat > "$temp/sshd_config" <<EOF
Port $port
ListenAddress 127.0.0.1
HostKey $temp/host-key
PidFile $temp/sshd.pid
AuthorizedKeysFile $temp/authorized
AllowUsers $(id -un)
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitEmptyPasswords no
PubkeyAuthentication yes
UsePAM no
AllowTcpForwarding no
PermitTunnel no
X11Forwarding no
ForceCommand $temp/force
EOF
/usr/sbin/sshd -D -e -f "$temp/sshd_config" > "$temp/sshd.log" 2>&1 &
pid=$!
sleep 1
if ! kill -0 "$pid" 2>/dev/null; then cat "$temp/sshd.log"; exit 1; fi
printf '[127.0.0.1]:%s %s\n' "$port" "$(cat "$temp/host-key.pub")" > "$temp/known_hosts"
printf '[127.0.0.1]:%s %s\n' "$port" "$(cat "$temp/wrong-key.pub")" > "$temp/wrong_hosts"
cat > "$temp/client" <<EOF
Host uwa-ci
    HostName 127.0.0.1
    User $(id -un)
    Port $port
    IdentityFile $temp/client-key
    IdentitiesOnly yes
    UserKnownHostsFile $temp/known_hosts
    GlobalKnownHostsFile /dev/null
EOF
cp "$temp/client" "$temp/bad-client"
sed -i "s|$temp/known_hosts|$temp/wrong_hosts|" "$temp/bad-client"
if UWA_SSH_CONFIG="$temp/bad-client" node cli.cjs service start --ssh uwa-ci > "$temp/bad-result"; then
  echo "Host key mismatch was not rejected"; exit 1
fi
grep -qi 'host key' "$temp/bad-result"
test ! -e "$temp/home/.uwa"
export UWA_SSH_CONFIG="$temp/client"
node cli.cjs service start --ssh uwa-ci > "$temp/first" || { cat "$temp/first" "$temp/sshd.log"; exit 1; }
node cli.cjs service start --ssh uwa-ci > "$temp/second"
node cli.cjs service status --ssh uwa-ci > "$temp/status"
python3 - "$temp" <<'PY'
import json
from pathlib import Path
import sys
p=Path(sys.argv[1])
a,b,c=[json.loads((p/f).read_text()) for f in ('first','second','status')]
assert a['installed'] and not b['installed']
assert a['pid']==b['pid']==c['pid']
assert a['runtime']==b['runtime']==c['runtime']
runtime=p/'home/.uwa/remote-runtime'
assert runtime.stat().st_mode & 0o777 == 0o700
d=json.loads((p/'home/.uwa/service/daemon.json').read_text())
port=f"{d['port']:04X}"
for line in Path('/proc/net/tcp').read_text().splitlines()[1:]:
    fields=line.split()
    if fields[1].endswith(':'+port) and fields[3]=='0A':
        assert fields[1].startswith('0100007F:'),line
        break
else:
    raise AssertionError('daemon loopback listener not found')
PY
node cli.cjs service stop --ssh uwa-ci
echo "PASS: real SSH host-key rejection, clean remote HOME, reuse, reconnect, loopback listener and stop"

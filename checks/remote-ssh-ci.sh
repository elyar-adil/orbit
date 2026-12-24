#!/usr/bin/env bash
# Real unprivileged OpenSSH integration test, using a disposable HOME and keys.
# Does not alter system SSH configuration, user credentials or any real project.
set -euo pipefail
cd "$(dirname "$0")/.."
# OpenSSH StrictModes rejects authorized_keys below world-writable /tmp
# on hosted Ubuntu. Keep fixture keys under the runner-owned temp directory.
temp=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/uwa-ssh.XXXXXX")
pid=
task=
cleanup() {
  if [[ -f "$temp/client" ]]; then
    if [[ -n "$task" ]]; then
      UWA_SSH_CONFIG="$temp/client" node cli.cjs bot stop "$task" --ssh uwa-ci >/dev/null 2>&1 || true
      sleep 1
    fi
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
# A fresh remote Bot uses a fixture provider only; no model API calls.
mkdir "$temp/home/test workspace"
cat > "$temp/bin/opencode" <<'EOF'
#!/usr/bin/env node
const fs=require("node:fs");
let prompt="";
process.stdin.setEncoding("utf8").on("data",s=>prompt+=s);
process.stdin.on("end",()=>{
  fs.appendFileSync("executions","one\n");
  console.log(JSON.stringify({type:"text",sessionID:"remote-fixture",part:{text:"start"}}));
  setTimeout(()=>{
    fs.writeFileSync("result","done");
    console.log(JSON.stringify({type:"text",part:{text:"finish"}}));
  },prompt.includes("Cancel work") ? 60000 : 2000);
});
EOF
chmod 700 "$temp/bin/opencode"
node cli.cjs bot create --name RemoteFixture --engine opencode --ssh uwa-ci > "$temp/bot"
bot=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["result"]["id"])' "$temp/bot")
node cli.cjs bot start "$bot" --root "$temp/home/test workspace" --prompt 'Run test' --background --key fixture-1 --ssh uwa-ci > "$temp/task"
task=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["result"]["id"])' "$temp/task")
node cli.cjs task events "$task" --ssh uwa-ci > "$temp/page1"
cursor=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["result"]["nextCursor"])' "$temp/page1")
# Original submission connection has terminated. Re-submit the SAME durable key.
node cli.cjs bot start "$bot" --root "$temp/home/test workspace" --prompt 'Run test' --background --key fixture-1 --ssh uwa-ci > "$temp/retry"
if node cli.cjs bot start "$bot" --root "$temp/home/test workspace" --prompt 'Different work' --background --key fixture-1 --ssh uwa-ci > "$temp/conflict"; then
  echo "Conflicting request key was not rejected"; exit 1
fi
grep -q 'different task' "$temp/conflict"
for i in $(seq 1 30); do
  node cli.cjs task get "$task" --ssh uwa-ci > "$temp/final"
  if grep -q '"state":"completed"' "$temp/final"; then break; fi
  sleep .15
done
node cli.cjs task events "$task" --after "$cursor" --ssh uwa-ci > "$temp/page2"
node cli.cjs task list --ssh uwa-ci > "$temp/tasks"
python3 - "$temp" <<'PYCODE'
import json
from pathlib import Path
import sys
p=Path(sys.argv[1])
a,b,c,e,f,g=[json.loads((p/n).read_text()) for n in ('task','retry','final','page1','page2','tasks')]
assert a['nodeId']==b['nodeId']==c['nodeId']==e['nodeId']==f['nodeId']==g['nodeId']
assert a['result']['id']==b['result']['id']==c['result']['id']
assert c['result']['state']=='completed'
assert len(g['result'])==1
events=e['result']['events']+f['result']['events']
assert len(set(v['seq'] for v in events))==len(events)
assert [v['event']['text'] for v in events if 'text' in v['event']]==['start','finish']
assert (p/'home/test workspace/executions').read_text()=='one\n'
assert (p/'home/test workspace/result').read_text()=='done'
PYCODE
# Idempotency survives daemon restart, not just a live process cache.
node cli.cjs service stop --ssh uwa-ci
node cli.cjs service start --ssh uwa-ci > "$temp/restart"
node cli.cjs bot start "$bot" --root "$temp/home/test workspace" --prompt 'Run test' --background --key fixture-1 --ssh uwa-ci > "$temp/after-restart"
python3 - "$temp" <<'PYCODE'
import json
from pathlib import Path
import sys
p=Path(sys.argv[1])
old=json.loads((p/'task').read_text())
new=json.loads((p/'after-restart').read_text())
assert old['nodeId']==new['nodeId']
assert old['result']['id']==new['result']['id']
assert new['result']['state']=='completed'
assert (p/'home/test workspace/executions').read_text()=='one\n'
PYCODE
if UWA_BOT_TOKEN=unbound node cli.cjs task list --ssh uwa-ci > "$temp/denied"; then
  echo "Bot credential unexpectedly allowed remote owner command"; exit 1
fi
grep -q 'cannot administer remote' "$temp/denied"
# Remote cancel is a request until the provider actually exits.
mkdir "$temp/home/cancel workspace"
node cli.cjs bot start "$bot" --root "$temp/home/cancel workspace" --prompt 'Cancel work' --background --key fixture-2 --ssh uwa-ci > "$temp/cancel-task"
task=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["result"]["id"])' "$temp/cancel-task")
node cli.cjs bot stop "$task" --ssh uwa-ci > "$temp/cancel-request"
for i in $(seq 1 30); do
  node cli.cjs task get "$task" --ssh uwa-ci > "$temp/cancel-final"
  if grep -q '"state":"cancelled"' "$temp/cancel-final"; then break; fi
  sleep .15
done
grep -q '"state":"cancelled"' "$temp/cancel-final"
test ! -e "$temp/home/cancel workspace/result"
node cli.cjs service stop --ssh uwa-ci
echo "PASS: remote cancellation confirmed after provider exit"
echo "PASS: remote task ID survived SSH disconnect; duplicate key reused execution; conflicting key rejected; cursor logs replayed once"
echo "PASS: real SSH host-key rejection, clean remote HOME, reuse, reconnect, loopback listener and stop"

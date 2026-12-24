#!/usr/bin/env bash
# Targeted encrypted peer acceptance, using real unprivileged OpenSSH and disposable fixture accounts.
# Does not alter system SSH configuration, user credentials or any real project.
set -Eeuo pipefail
trap 'echo "peer targeted fixture failed at line $LINENO" >&2' ERR
cd "$(dirname "$0")/.."
# OpenSSH StrictModes rejects authorized_keys below world-writable /tmp
# on hosted Ubuntu. Keep fixture keys under the runner-owned temp directory.
temp=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/uwa-ssh.XXXXXX")
pid=
pid2=
task=
local_task=
local_state=
peer_state=
remote_job=
remote_node=
cleanup() {
  if [[ -n "$peer_state" ]]; then UWA_STATE_DIR="$peer_state" node cli.cjs service stop >/dev/null 2>&1 || true; fi
  if [[ -n "$local_state" ]]; then
    if [[ -n "$local_task" ]]; then UWA_STATE_DIR="$local_state" node cli.cjs bot stop "$local_task" >/dev/null 2>&1 || true; fi
    sleep 1
    UWA_STATE_DIR="$local_state" node cli.cjs service stop >/dev/null 2>&1 || true
  fi
  if [[ -f "$temp/client" ]]; then
    if [[ -n "$remote_job" && -n "$remote_node" ]]; then
      UWA_SSH_CONFIG="$temp/client" node cli.cjs worker cancel "$remote_job" --ssh uwa-ci --node "$remote_node" >/dev/null 2>&1 || true
      sleep 1
    fi
    if [[ -n "$task" ]]; then
      UWA_SSH_CONFIG="$temp/client" node cli.cjs bot stop "$task" --ssh uwa-ci >/dev/null 2>&1 || true
      sleep 1
    fi
    UWA_SSH_CONFIG="$temp/client" node cli.cjs service stop --ssh uwa-ci >/dev/null 2>&1 || true
  fi
  if [[ -n "$pid2" ]]; then UWA_SSH_CONFIG="$temp/client" node cli.cjs service stop --ssh uwa-ci-2 >/dev/null 2>&1 || true; fi
  if [[ -n "$pid2" ]]; then kill "$pid2" 2>/dev/null || true; wait "$pid2" 2>/dev/null || true; fi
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
# A second real SSH listener has a distinct host key and private service HOME.
# Both can see the same fixture path; their node identities must remain separate.
mkdir -m 700 "$temp/home2"
ssh-keygen -q -t ed25519 -N '' -f "$temp/host-key2"
cat > "$temp/force2" <<EOF
#!/bin/sh
export HOME='$temp/home2'
exec sh -c "\$SSH_ORIGINAL_COMMAND"
EOF
chmod 700 "$temp/force2"
port2=$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1]); s.close()')
sed -e "s|Port $port|Port $port2|" -e 's|host-key$|host-key2|' -e 's|sshd.pid$|sshd2.pid|' -e 's|/force$|/force2|' "$temp/sshd_config" > "$temp/sshd_config2"
/usr/sbin/sshd -D -e -f "$temp/sshd_config2" > "$temp/sshd2.log" 2>&1 &
pid2=$!
sleep 1
if ! kill -0 "$pid2" 2>/dev/null; then cat "$temp/sshd2.log"; exit 1; fi
printf '[127.0.0.1]:%s %s\n' "$port2" "$(cat "$temp/host-key2.pub")" >> "$temp/known_hosts"
sed -e 's|Host uwa-ci$|Host uwa-ci-alias|' "$temp/client" > "$temp/alias"
sed -e 's|Host uwa-ci$|Host uwa-ci-2|' -e "s|Port $port$|Port $port2|" "$temp/client" > "$temp/second-alias"
cat "$temp/alias" "$temp/second-alias" >> "$temp/client"
node cli.cjs bot create --name RemoteFixture --engine opencode --ssh uwa-ci > "$temp/bot"
bot=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["result"]["id"])' "$temp/bot")
remote_node=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["nodeId"])' "$temp/bot")
primary_root="$temp/home/primary workspace"
mkdir "$primary_root"
git -C "$primary_root" init -q --initial-branch=main
git -C "$primary_root" -c user.name=Fixture -c user.email=fixture@example.invalid commit --allow-empty -qm primary-base
node cli.cjs bot update "$bot" --inbox-root "$primary_root" --ssh uwa-ci --node "$remote_node" >/dev/null
node cli.cjs session primary "$bot" --root "$primary_root" --ssh uwa-ci --node "$remote_node" > "$temp/primary-first"
primary_id=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["result"]["id"])' "$temp/primary-first")
HOME="$temp/home2" node -e 'require("./service.cjs").service("bot.import",{profiles:[{id:process.argv[1],name:"RemoteFixture",agent:"opencode"}]})' "$bot"
node cli.cjs service start --ssh uwa-ci-2 >/dev/null
remote_node2=$(node cli.cjs bot whoami --ssh uwa-ci-2 | python3 -c 'import json,sys;print(json.load(sys.stdin)["nodeId"])')
node cli.cjs session primary "$bot" --root "$primary_root" --ssh uwa-ci-2 --node "$remote_node2" > "$temp/primary-node2"
node cli.cjs service stop --ssh uwa-ci-2 >/dev/null
cat > "$temp/bin/opencode" <<'NODE'
#!/usr/bin/env node
const fs=require("node:fs");
let prompt="";
process.stdin.setEncoding("utf8").on("data",v=>prompt+=v).on("end",()=>{
  const body=prompt.match(/PEER_CROSS_[A-Z]+/)[0];
  fs.appendFileSync("peer-order",body+"\n");
  console.log(JSON.stringify({type:"text",sessionID:"peer-receiver",part:{text:"CROSS_REPLY_"+body}}));
});
NODE
chmod 700 "$temp/bin/opencode"
if [[ "${UWA_PEER_GUI:-0}" == 1 ]]; then
  # Both fixture accounts explicitly own a disposable key/known-host config.
  # No desktop or user credentials are copied into a real remote account.
  for home in "$temp/home" "$temp/home2"; do
    printf 'export PATH=%q:$PATH\nexport UWA_SSH_CONFIG=%q\n' "$temp/bin" "$temp/client" > "$home/.profile"
  done
  node cli.cjs bot update "$bot" --inbox-root "$primary_root" --ssh uwa-ci-2 --node "$remote_node2" >/dev/null
  node cli.cjs service stop --ssh uwa-ci >/dev/null
  sleep .5
  cat > "$temp/bin/opencode" <<'NODE'
#!/usr/bin/env node
const fs=require("node:fs"),cp=require("node:child_process");
const uwa=(...args)=>JSON.parse(cp.execFileSync("uwa",args,{encoding:"utf8"}));
let prompt="";
process.stdin.setEncoding("utf8").on("data",x=>prompt+=x).on("end",()=>{
  const send=prompt.match(/GUI_PEER_SEND_([A-Z]+)/);
  if(send){
    const routes=uwa("peer","routes");
    if(routes.length!==1||routes[0].target||routes[0].privateKey)throw Error("unexpected task route exposure");
    const body="GUI_PEER_BODY_"+send[1];
    const m=uwa("peer","send",routes[0].id,"--body",body,"--key","gui-peer-"+send[1]);
    if(uwa("peer","send",routes[0].id,"--body",body,"--key","gui-peer-"+send[1]).id!==m.id)throw Error("duplicate");
    fs.writeFileSync("sent-"+send[1]+".json",JSON.stringify(m));
    console.log(JSON.stringify({type:"text",sessionID:"gui-source",part:{text:"Tracked "+m.id}}));
  }else{
    const body=prompt.match(/GUI_PEER_BODY_[A-Z]+/)[0];
    fs.appendFileSync("peer-gui-order",body+"\n");
    console.log(JSON.stringify({type:"text",sessionID:"gui-receiver",part:{text:"GUI_PEER_REPLY_"+body}}));
  }
});
NODE
  chmod 700 "$temp/bin/opencode"
  node cli.cjs service start --ssh uwa-ci >/dev/null
  node cli.cjs service start --ssh uwa-ci-2 >/dev/null
  export UWA_PEER_GUI_FIXTURE="$temp/peer-gui-fixture.json" UWA_FIXTURE_NODE="$(command -v node)"
  python3 - "$temp" "$primary_root" "$bot" "$remote_node" "$remote_node2" "$primary_id" <<'PYCODE'
import json,sys
from pathlib import Path
p=Path(sys.argv[1]);other=json.loads((p/"primary-node2").read_text())["result"]["id"]
(p/"peer-gui-fixture.json").write_text(json.dumps(dict(dir=str(p),root=sys.argv[2],bot=sys.argv[3],node1=sys.argv[4],node2=sys.argv[5],primary1=sys.argv[6],primary2=other)))
PYCODE
  if [[ "${UWA_HEADLESS:-0}" == 1 ]]; then
    node_modules/.bin/electron --no-sandbox --headless --ozone-platform=headless --ozone-override-screen-size=1360,880 checks/peer-routes-desktop.cjs
  else
    xvfb-run -a node_modules/.bin/electron --no-sandbox checks/peer-routes-desktop.cjs
  fi
  # Electron has fully exited. The independent remote source daemon now
  # initiates another real encrypted delivery using only its fixture account.
  node cli.cjs bot start "$bot" --root "$primary_root" --prompt GUI_PEER_SEND_AFTER --background --key peer-gui-after-task --ssh uwa-ci-2 --node "$remote_node2" > "$temp/peer-gui-after-task"
  for i in $(seq 1 100); do [[ -s "$primary_root/sent-AFTER.json" ]] && break; sleep .2; done
  test -s "$primary_root/sent-AFTER.json"
  after=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["id"])' "$primary_root/sent-AFTER.json")
  for i in $(seq 1 100); do
    HOME="$temp/home2" UWA_STATE_DIR="$temp/home2/.uwa/service" node cli.cjs peer get "$after" > "$temp/peer-gui-after-receipt"
    grep -q '"state":"completed"' "$temp/peer-gui-after-receipt" && break
    sleep .2
  done
  python3 - "$temp/peer-gui-after-receipt" "$primary_id" "$primary_root/peer-gui-order" <<'PYCODE'
import json,sys
from pathlib import Path
r=json.loads(Path(sys.argv[1]).read_text())
assert r["state"]=="completed" and r["receipt"]["primarySessionId"]==sys.argv[2]
assert r["receipt"]["result"]=="GUI_PEER_REPLY_GUI_PEER_BODY_AFTER"
assert Path(sys.argv[3]).read_text().splitlines()==["GUI_PEER_BODY_OUT","GUI_PEER_BODY_IN","GUI_PEER_BODY_AFTER"]
PYCODE
  echo "PASS remote-source resident daemon sent and reconciled actual peer receipt after Electron fully exited"
else
  source checks/peer-ssh-scenario.sh
fi

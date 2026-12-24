#!/usr/bin/env bash
# Upgrade only disposable two-node SSH fixture from exact published v2.0.17.
set -Eeuo pipefail
cd "$(dirname "$0")/.."
trap 'echo "upgrade fixture failed at line $LINENO" >&2' ERR
temp=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/uwa-upgrade.XXXXXX")
pid=; pid2=
cleanup(){
  touch "$temp/home/primary workspace/release-server" 2>/dev/null || true
  for host in uwa-ci uwa-ci-2; do
    UWA_SSH_CONFIG="$temp/client" node cli.cjs service stop --ssh "$host" >/dev/null 2>&1 || true
    UWA_SSH_CONFIG="$temp/client" node "$temp/old/cli.cjs" service stop --ssh "$host" >/dev/null 2>&1 || true
  done
  for home in "$temp/home" "$temp/home2"; do
    if [[ -f "$home/.uwa/remote-runtime/cli.cjs" ]]; then HOME="$home" UWA_STATE_DIR="$home/.uwa/service" node "$home/.uwa/remote-runtime/cli.cjs" service stop >/dev/null 2>&1 || true; fi
  done
  for child in "$pid" "$pid2"; do if [[ -n "$child" ]]; then kill "$child" 2>/dev/null || true; wait "$child" 2>/dev/null || true; fi; done
  rm -rf "$temp"
}
trap cleanup EXIT
mkdir "$temp/old"
git archive de7bf43f9c495e152088981c70666d9b95421ede | tar -x -C "$temp/old"
mkdir -m 700 "$temp/home" "$temp/bin"
real_node=$(command -v node)
cat > "$temp/bin/node" <<EOF
#!/bin/sh
if [ "\$#" -ge 3 ] && [ "\$2" = service ] && [ "\$3" = start ] && [ -f "\$HOME/.uwa/remote-runtime/peers.cjs" ]; then
  if [ -f "\$HOME/fail-upgrade" ]; then
    echo '{"error":"fixture candidate health failure"}'
    exit 1
  fi
fi
if [ "\$#" -ge 3 ] && [ "\$2" = service ] && [ "\$3" = status ] && [ -f "\$HOME/.uwa/remote-runtime/peers.cjs" ] && [ -f "\$HOME/interrupt-upgrade" ]; then
  rm "\$HOME/interrupt-upgrade"
  kill -TERM "\$PPID"
  exit 1
fi
exec '$real_node' "\$@"
EOF
chmod 700 "$temp/bin/node"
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
export UWA_SSH_CONFIG="$temp/client"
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
node "$temp/old/cli.cjs" service start --ssh uwa-ci > "$temp/old-first"
node "$temp/old/cli.cjs" service start --ssh uwa-ci-2 > "$temp/old-second"
node "$temp/old/cli.cjs" bot create --name RemoteUpgradeFixture --engine opencode --ssh uwa-ci > "$temp/bot"
bot=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["result"]["id"])' "$temp/bot")
remote_node=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["nodeId"])' "$temp/bot")
remote_node2=$(node "$temp/old/cli.cjs" bot whoami --ssh uwa-ci-2 | python3 -c 'import json,sys;print(json.load(sys.stdin)["nodeId"])')
primary_root="$temp/home/primary workspace"
mkdir "$primary_root"
git -C "$primary_root" init -q --initial-branch=main
git -C "$primary_root" -c user.name=Fixture -c user.email=fixture@example.invalid commit --allow-empty -qm primary-base
node "$temp/old/cli.cjs" bot update "$bot" --inbox-root "$primary_root" --ssh uwa-ci --node "$remote_node" >/dev/null
node "$temp/old/cli.cjs" session primary "$bot" --root "$primary_root" --ssh uwa-ci --node "$remote_node" > "$temp/primary"
primary_id=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["result"]["id"])' "$temp/primary")
cat > "$temp/bin/opencode" <<'NODE'
#!/usr/bin/env node
const fs=require("node:fs");
let prompt="";
process.stdin.setEncoding("utf8").on("data",v=>prompt+=v).on("end",()=>{
  fs.appendFileSync("server-order","start\n");
  const timer=setInterval(()=>{if(fs.existsSync("release-server")){
    clearInterval(timer);fs.appendFileSync("server-order","done\n");
    console.log(JSON.stringify({type:"text",sessionID:"upgrade-receiver",part:{text:"UPGRADE_REPLY"}}));
  }},75);
});
NODE
chmod 700 "$temp/bin/opencode"
export UWA_STATE_DIR="$temp/upgrade-client"
python3 - "$temp" "$primary_root" "$remote_node" "$remote_node2" "$bot" "$primary_id" <<'PYCODE'
import json,sys,subprocess
from pathlib import Path
p=Path(sys.argv[1]);root=sys.argv[2]
b=dict(nodeId=sys.argv[3],root=root,repoRoot=root,base=subprocess.check_output(["git","-C",root,"rev-parse","HEAD"],text=True).strip(),branch="main")
(p/"upgrade-fixture.json").write_text(json.dumps(dict(binding=b,node2=sys.argv[4],botId=sys.argv[5],primaryId=sys.argv[6],root=root,dir=str(p))))
PYCODE
node checks/server-upgrade-ssh.cjs "$temp/upgrade-fixture.json"
if [[ "${UWA_SERVER_GUI:-0}" == 1 ]]; then
  export UWA_SERVER_UPGRADE_FIXTURE="$temp/upgrade-fixture.json"
  if [[ "${UWA_HEADLESS:-0}" == 1 ]]; then
    node_modules/.bin/electron --no-sandbox --headless --ozone-platform=headless --ozone-override-screen-size=1360,880 checks/server-upgrade-desktop.cjs
  else
    xvfb-run -a node_modules/.bin/electron --no-sandbox checks/server-upgrade-desktop.cjs
  fi
  node checks/server-upgrade-ssh.cjs "$temp/upgrade-fixture.json" verify
else
  node checks/server-upgrade-ssh.cjs "$temp/upgrade-fixture.json" finish
fi

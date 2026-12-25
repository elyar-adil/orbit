#!/usr/bin/env bash
# Real unprivileged OpenSSH integration test, using a disposable HOME and keys.
# Does not alter system SSH configuration, user credentials or any real project.
set -euo pipefail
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
# A fresh remote Bot uses a fixture provider only; no model API calls.
mkdir "$temp/home/test workspace"
cat > "$temp/bin/opencode" <<'EOF'
#!/usr/bin/env node
const fs=require("node:fs");
let prompt="";
process.stdin.setEncoding("utf8").on("data",s=>prompt+=s);
process.stdin.on("end",()=>{
  fs.appendFileSync("executions","one\n");
  fs.writeFileSync("memory-prompt",prompt);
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
remote_node=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["nodeId"])' "$temp/bot")
# Explicitly pinned owner remote memory operations; local and remote databases
# intentionally contain the same Bot id but must not share records.
UWA_STATE_DIR="$temp/memory-local-state" node -e 'require("./service.cjs").service("bot.import",{profiles:[{id:process.argv[1],name:"LocalMemoryFixture",agent:"opencode"}]})' "$bot"
UWA_STATE_DIR="$temp/memory-local-state" node cli.cjs memory put --bot "$bot" --key preference --body LOCAL_NODE_ONLY > "$temp/local-memory"
node cli.cjs memory put --bot "$bot" --key preference --body REMOTE_NODE_ONLY --source 'SSH fixture owner' --ssh uwa-ci --node "$remote_node" > "$temp/remote-memory"
node cli.cjs memory list --bot "$bot" --ssh uwa-ci --node "$remote_node" > "$temp/remote-memory-list"
UWA_STATE_DIR="$temp/memory-local-state" node cli.cjs memory list --bot "$bot" > "$temp/local-memory-list"
if node cli.cjs memory put --bot "$bot" --key intrude --body MUST_NOT_WRITE --ssh uwa-ci --node wrong-node > "$temp/memory-denied"; then
  echo "Wrong node unexpectedly accepted memory mutation"; exit 1
fi
grep -q 'identity mismatch' "$temp/memory-denied"
node cli.cjs bot update "$bot" --memory-policy inject --ssh uwa-ci --node "$remote_node" > "$temp/remote-policy"
python3 - "$temp" "$remote_node" <<'PYCODE'
import json,sys
from pathlib import Path
p=Path(sys.argv[1])
def read(name):return json.loads((p/name).read_text())
local=read("local-memory-list")
remote=read("remote-memory-list")["result"]
assert len(local)==len(remote)==1
assert local[0]["botId"]==remote[0]["botId"]
assert local[0]["nodeId"]!=remote[0]["nodeId"]==sys.argv[2]
assert local[0]["body"]=="LOCAL_NODE_ONLY" and remote[0]["body"]=="REMOTE_NODE_ONLY"
assert remote[0]["source"]=="SSH fixture owner"
assert read("remote-policy")["result"]["memoryPolicy"]=="inject"
PYCODE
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
prompt=(p/'home/test workspace/memory-prompt').read_text()
assert 'REMOTE_NODE_ONLY' in prompt and 'LOCAL_NODE_ONLY' not in prompt
PYCODE
echo "PASS: pinned SSH memory owner operations, distinct node DBs and remote runtime context isolation"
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

# Automatic A → remote B → A with pinned remote node, repo, base and check.
# A lost-ack wrapper still makes the real verified OpenSSH request; only the
# first worker.start response is discarded after the remote side executed it.
node cli.cjs service start --ssh uwa-ci > "$temp/delegate-daemon"
remote_node=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["nodeId"])' "$temp/bot")
repo="$temp/home/remote git project"
mkdir "$repo"
git -C "$repo" init -q
printf 'original\n' > "$repo/README"
git -C "$repo" add README
git -C "$repo" -c user.name=Fixture -c user.email=fixture@example.invalid commit -qm initial
base=$(git -C "$repo" rev-parse HEAD)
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
node checks/desktop-pinned.cjs "$temp" "$remote_node" || { cat "$temp/sshd.log" "$temp/sshd2.log"; exit 1; }
if [[ "${UWA_PINNED_GUI:-0}" == 1 ]]; then
  export UWA_DESKTOP_FIXTURE="$temp/desktop-pinned.json"
  if [[ "${UWA_HEADLESS:-0}" == 1 ]]; then
    node_modules/.bin/electron --no-sandbox --headless --ozone-platform=headless checks/workspace-desktop.cjs
  else
    xvfb-run -a node_modules/.bin/electron --no-sandbox checks/workspace-desktop.cjs
  fi
fi
# Verified remote primary identity, actual peer routing on its own node.
# The second listener intentionally registers the same immutable Bot ID and
# sees the same absolute root, but must never expose the first node's history.
primary_root="$temp/home/primary workspace"
mkdir "$primary_root"
git -C "$primary_root" init -q --initial-branch=main
git -C "$primary_root" -c user.name=Fixture -c user.email=fixture@example.invalid commit --allow-empty -qm primary-base
node cli.cjs bot update "$bot" --inbox-root "$primary_root" --ssh uwa-ci --node "$remote_node" > "$temp/primary-bound"
node cli.cjs bot create --name RemoteSender --engine opencode --inbox-root "$primary_root" --ssh uwa-ci --node "$remote_node" > "$temp/primary-sender"
primary_sender=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["result"]["id"])' "$temp/primary-sender")
node cli.cjs session primary "$bot" --root "$primary_root" --ssh uwa-ci --node "$remote_node" > "$temp/primary-first"
primary_id=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["result"]["id"])' "$temp/primary-first")
node cli.cjs session primary "$bot" --root "$primary_root" --ssh uwa-ci-alias --node "$remote_node" > "$temp/primary-alias"
node cli.cjs session primary "$primary_sender" --root "$primary_root" --ssh uwa-ci --node "$remote_node" > "$temp/primary-sender-main"
sender_primary=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["result"]["id"])' "$temp/primary-sender-main")
if node cli.cjs session primary "$bot" --root "$primary_root" --ssh uwa-ci > "$temp/unpinned-primary"; then
  echo "Unpinned primary unexpectedly allowed"; exit 1
fi
if node cli.cjs session primary "$bot" --root "$primary_root" --ssh uwa-ci --node wrong-node > "$temp/wrong-node-primary"; then
  echo "Wrong-node primary unexpectedly allowed"; exit 1
fi
if node cli.cjs bot start "$bot" --primary --primary-id "$sender_primary" --root "$primary_root" --prompt wrong --background --key bad-primary --ssh uwa-ci --node "$remote_node" > "$temp/wrong-primary"; then
  echo "Foreign primary unexpectedly allowed"; exit 1
fi
grep -q 'identity mismatch' "$temp/wrong-primary"
if node cli.cjs bot start "$bot" --primary --primary-id "$primary_id" --root "$temp/home/test workspace" --prompt wrong --background --key bad-root --ssh uwa-ci --node "$remote_node" > "$temp/wrong-root-primary"; then
  echo "Foreign root unexpectedly allowed"; exit 1
fi
if UWA_BOT_TOKEN=unbound node cli.cjs session primary "$bot" --root "$primary_root" --ssh uwa-ci --node "$remote_node" > "$temp/denied-primary"; then
  echo "Bot credential unexpectedly allowed remote primary owner query"; exit 1
fi
# Same ID in separate node database (fixture setup only).
HOME="$temp/home2" node -e 'require("./service.cjs").service("bot.import",{profiles:[{id:process.argv[1],name:"RemoteFixture",agent:"opencode"}]})' "$bot"
node cli.cjs service start --ssh uwa-ci-2 >/dev/null
remote_node2=$(node cli.cjs bot whoami --ssh uwa-ci-2 | python3 -c 'import json,sys;print(json.load(sys.stdin)["nodeId"])')
node cli.cjs session primary "$bot" --root "$primary_root" --ssh uwa-ci-2 --node "$remote_node2" > "$temp/primary-node2"
if node cli.cjs session primary "$bot" --root "$primary_root" --ssh uwa-ci-2 --node "$remote_node" > "$temp/primary-rebound"; then
  echo "Rebound alias exposed primary history"; exit 1
fi
UWA_STATE_DIR="$temp/memory-local-state" node cli.cjs session primary "$bot" --root "$primary_root" > "$temp/primary-local"
cat > "$temp/bin/opencode" <<'EOF'
#!/usr/bin/env node
const fs=require("node:fs"),cp=require("node:child_process");
let prompt="";
const reply=text=>console.log(JSON.stringify({type:"text",sessionID:"remote-primary-provider",part:{text}}));
process.stdin.setEncoding("utf8").on("data",v=>prompt+=v).on("end",()=>{
  const uwa=(...args)=>JSON.parse(cp.execFileSync("uwa",args,{encoding:"utf8"}));
  if(prompt.includes("Current owner message:")){
    const body=prompt.split("Current owner message:\n").at(-1).split("\n\nUwa")[0].trim();
    fs.appendFileSync("gui-order","start:"+body+"\n");
    if(body==="GUI_STOP"||body==="GUI_AFTER_STOP"){
      const flag=process.argv.indexOf("--session");
      fs.appendFileSync("gui-provider-resume",JSON.stringify({body,session:flag<0?null:process.argv[flag+1]})+"\n");
      // Real provider output identifies the established conversation before
      // a confirmed Stop; do not wait for a completed reply to emit it.
      console.log(JSON.stringify({type:"step_start",sessionID:"remote-primary-provider"}));
    }
    const done=()=>{fs.appendFileSync("gui-order","done:"+body+"\n");reply("GUI_REPLY_"+body);};
    if(body==="GUI_HOLD"||body==="GUI_STOP"||body==="GUI_TASK_HOLD"){
      const timer=setInterval(()=>{if(fs.existsSync("release-"+body)){clearInterval(timer);done();}},70);
    }else if(body==="GUI_FAIL"){setTimeout(()=>{console.error("fixture failure");process.exitCode=4;},800);}
    else done();
  }else if(prompt.includes("PRIMARY_BUSY")){
    fs.appendFileSync("primary-order","busy-start\n");
    setTimeout(()=>{fs.appendFileSync("primary-order","busy-end\n");reply("BUSY_DONE");},10000);
  }else if(prompt.includes("PRIMARY_SEND")){
    const peer=uwa("bot","discover").find(x=>x.name==="RemoteFixture");
    const m=uwa("message","send",peer.id,"--body","PEER_FIRST","--key","remote-peer-first");
    if(uwa("message","send",peer.id,"--body","PEER_FIRST","--key","remote-peer-first").id!==m.id)throw Error("duplicate");
    const n=uwa("message","send",peer.id,"--body","PEER_SECOND","--key","remote-peer-second");
    reply(uwa("message","wait",m.id).result+" "+uwa("message","wait",n.id).result);
  }else if(prompt.includes("PEER_CROSS_")){
    const body=prompt.match(/PEER_CROSS_[A-Z]+/)[0];
    fs.appendFileSync("peer-order",body+"\n");
    reply("CROSS_REPLY_"+body);
  }else if(prompt.includes("PEER_FIRST")||prompt.includes("PEER_SECOND")){
    const payload=prompt.includes("PEER_SECOND")?"second":"first";
    fs.appendFileSync("primary-order",payload+"\n");
    reply("REMOTE_REPLY_"+payload);
  }else throw Error("unexpected prompt");
});
EOF
chmod 700 "$temp/bin/opencode"
node cli.cjs bot start "$bot" --primary --primary-id "$primary_id" --root "$primary_root" --prompt PRIMARY_BUSY --background --key primary-busy --ssh uwa-ci --node "$remote_node" > "$temp/primary-busy"
for i in $(seq 1 30); do [[ -f "$primary_root/primary-order" ]] && break; sleep .15; done
# Lose a real SSH ACK after the remote daemon accepted the user's message.
# The local caller must report unknown; the same durable request key may be
# reconciled via another verified alias, never by a new start key.
mkdir "$temp/primary-loss-bin"
cat > "$temp/primary-loss-bin/ssh" <<'NODE'
#!/usr/bin/env node
const fs=require("node:fs"),cp=require("node:child_process");
const input=fs.readFileSync(0),q=JSON.parse(input);
const result=cp.spawnSync("/usr/bin/ssh",process.argv.slice(2),{input,maxBuffer:4*1024*1024});
if(q.method==="rpc"&&q.argv?.[0]==="bot"&&q.argv?.[1]==="start"&&q.argv.includes("--key=primary-send")&&result.status===0){
  const answer=JSON.parse(result.stdout.toString());
  if(answer.value?.result?.id){
    fs.writeFileSync(process.env.UWA_PRIMARY_LOST_ACK,answer.value.result.id);
    process.stderr.write("fixture SSH reply lost after confirmed remote admission\n");
    process.exit(255);
  }
}
process.stdout.write(result.stdout||"");process.stderr.write(result.stderr||"");process.exit(result.status??1);
NODE
chmod 700 "$temp/primary-loss-bin/ssh"
if PATH="$temp/primary-loss-bin:$PATH" UWA_PRIMARY_LOST_ACK="$temp/primary-lost-ack" node cli.cjs bot start "$primary_sender" --primary --primary-id "$sender_primary" --root "$primary_root" --prompt PRIMARY_SEND --background --key primary-send --ssh uwa-ci --node "$remote_node" > "$temp/primary-unknown"; then
  echo "Lost primary acknowledgement falsely confirmed"; exit 1
fi
grep -q '"state":"unknown"' "$temp/primary-unknown"
test -s "$temp/primary-lost-ack"
node cli.cjs bot start "$primary_sender" --primary --primary-id "$sender_primary" --root "$primary_root" --prompt PRIMARY_SEND --background --key primary-send --ssh uwa-ci-alias --node "$remote_node" > "$temp/primary-send"
primary_task=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["result"]["id"])' "$temp/primary-send")
# Actually observe both peer requests queued while the remote primary is busy.
for i in $(seq 1 10); do
  node cli.cjs session primary "$bot" --root "$primary_root" --ssh uwa-ci --node "$remote_node" > "$temp/primary-queued"
  if python3 - "$temp/primary-queued" <<'PYCODE'
import json,sys
m=json.load(open(sys.argv[1]))["result"]["messages"]
assert len(m)==2 and all(x["state"]=="pending" and x["delivery"]=="queued" for x in m)
PYCODE
  then break; fi
  sleep .15
done
python3 - "$temp/primary-queued" <<'PYCODE'
import json,sys
m=json.load(open(sys.argv[1]))["result"]["messages"]
assert len(m)==2 and all(x["state"]=="pending" and x["delivery"]=="queued" for x in m)
PYCODE
for i in $(seq 1 50); do
  node cli.cjs task get "$primary_task" --ssh uwa-ci --node "$remote_node" > "$temp/primary-send-final"
  if grep -q '"state":"completed"' "$temp/primary-send-final"; then break; fi
  sleep .2
done
# Same idempotent key after disconnect/reconnect must reuse the exact task.
node cli.cjs bot start "$primary_sender" --primary --primary-id "$sender_primary" --root "$primary_root" --prompt PRIMARY_SEND --background --key primary-send --ssh uwa-ci-alias --node "$remote_node" > "$temp/primary-send-retry"
node cli.cjs session primary "$bot" --root "$primary_root" --ssh uwa-ci --node "$remote_node" > "$temp/primary-receipts"
node cli.cjs session primary "$bot" --root "$primary_root" --ssh uwa-ci-2 --node "$remote_node2" > "$temp/primary-node2-after"
node cli.cjs service stop --ssh uwa-ci >/dev/null
node cli.cjs service start --ssh uwa-ci >/dev/null
node cli.cjs session primary "$bot" --root "$primary_root" --ssh uwa-ci-alias --node "$remote_node" > "$temp/primary-after-restart"
# Read-only catalog must return authoritative scoped Bot IDs and never
# create a primary for an unrelated Bot or a new workspace.
python3 - "$temp" "$primary_root" "$remote_node" "$remote_node2" "$bot" "$primary_id" <<'PYCODE'
import json,sys,subprocess
from pathlib import Path
p=Path(sys.argv[1]);root=sys.argv[2];node1,node2=sys.argv[3:5]
base=subprocess.check_output(["git","-C",root,"rev-parse","HEAD"],text=True).strip()
a=dict(nodeId=node1,root=root,repoRoot=root,base=base,branch="main")
b=dict(a,nodeId=node2)
other=json.loads((p/"primary-node2").read_text())["result"]["id"]
(p/"remote-primary-desktop.json").write_text(json.dumps(dict(repo=root,node1=node1,node2=node2,botId=sys.argv[5],primary1=sys.argv[6],primary2=other,binding1=a,binding2=b)))
PYCODE
node - "$temp/remote-primary-desktop.json" <<'NODE'
const assert=require("node:assert/strict"),fs=require("node:fs");
const f=JSON.parse(fs.readFileSync(process.argv[2]));
const {request}=require("./backend.cjs");
(async()=>{
 const a={target:"uwa-ci",root:f.repo,binding:f.binding1};
 const b={target:"uwa-ci-2",root:f.repo,binding:f.binding2};
 const list=await request({...a,op:"remotePrimaryCatalog"});
 assert(list.bots.some(x=>x.id===f.botId&&x.primaryId===f.primary1));
 assert(list.bots.every(x=>!Object.hasOwn(x,"memory")));
 const other=await request({...b,op:"remotePrimaryCatalog"});
 assert.equal(other.bots.find(x=>x.id===f.botId).primaryId,f.primary2);
 const view=await request({...a,op:"remotePrimaryView",botId:f.botId,primaryId:f.primary1});
 assert.deepEqual(view.messages.map(x=>x.result),["REMOTE_REPLY_first","REMOTE_REPLY_second"]);
 assert(view.canSend===true && view.queue.length===0);
 await assert.rejects(request({...b,op:"remotePrimaryView",botId:f.botId,primaryId:f.primary1}),/identity mismatch|not registered/);
 await assert.rejects(request({...a,target:"uwa-ci-2",op:"remotePrimaryCatalog"}),/identity mismatch/);
 await assert.rejects(Promise.resolve().then(()=>request({...a,binding:null,op:"remotePrimaryCatalog"})),/Verified committed SSH/);
 await assert.rejects(request({...a,binding:{...a.binding,base:"f".repeat(40)},op:"remotePrimaryCatalog"}),/base or branch changed/);
 console.log("PASS read-only actual SSH catalog/view node+root+Git binding and same-ID primary isolation");
})().catch(e=>{console.error(e);process.exitCode=1});
NODE
if [[ "${UWA_PINNED_GUI:-0}" == 1 ]]; then
  export UWA_REMOTE_PRIMARY_FIXTURE="$temp/remote-primary-desktop.json"
  mkdir "$temp/gui-loss-bin"
  cat > "$temp/gui-loss-bin/ssh" <<'NODE'
#!/usr/bin/env node
const fs=require("node:fs"),cp=require("node:child_process");
const input=fs.readFileSync(0);let q={};try{q=JSON.parse(input)}catch{}
if(q.method==="rpc"&&q.argv?.[0]==="session"&&q.argv?.[1]==="enqueue"&&q.argv.includes("--body=GUI_LOST_BEFORE")&&!fs.existsSync(process.env.UWA_GUI_BEFORE_ACK)){
  const get=flag=>q.argv.find(x=>x.startsWith(flag+"="))?.slice(flag.length+1);
  fs.writeFileSync(process.env.UWA_GUI_BEFORE_ACK,JSON.stringify({key:get("--key"),binding:JSON.parse(get("--binding-json")),body:get("--body")}));
  process.stderr.write("fixture disconnected before SSH submission reached remote\n");process.exit(255);
}
const result=cp.spawnSync("/usr/bin/ssh",process.argv.slice(2),{input,maxBuffer:4*1024*1024});
if(q.method==="rpc"&&q.argv?.[0]==="session"&&q.argv?.[1]==="enqueue"&&q.argv.includes("--body=GUI_LOST")&&result.status===0&&!fs.existsSync(process.env.UWA_GUI_LOST_ACK)){
  const answer=JSON.parse(result.stdout.toString());
  if(answer.value?.result?.id){fs.writeFileSync(process.env.UWA_GUI_LOST_ACK,answer.value.result.id);process.stderr.write("fixture lost GUI enqueue acknowledgement\n");process.exit(255);}
}
if(q.method==="rpc"&&q.argv?.[0]==="session"&&q.argv?.[1]==="task-create"&&result.status===0&&!fs.existsSync(process.env.UWA_GUI_TASK_ACK)){
  const answer=JSON.parse(result.stdout.toString());
  if(answer.value?.result?.id){fs.writeFileSync(process.env.UWA_GUI_TASK_ACK,answer.value.result.id);process.stderr.write("fixture lost GUI task creation acknowledgement\n");process.exit(255);}
}
process.stdout.write(result.stdout||"");process.stderr.write(result.stderr||"");process.exit(result.status??1);
NODE
  chmod 700 "$temp/gui-loss-bin/ssh"
  export UWA_GUI_LOST_ACK="$temp/gui-lost-ack"
  export UWA_GUI_TASK_ACK="$temp/gui-task-ack"
  export UWA_GUI_BEFORE_ACK="$temp/gui-before-ack"
  if [[ "${UWA_HEADLESS:-0}" == 1 ]]; then
    PATH="$temp/gui-loss-bin:$PATH" node_modules/.bin/electron --no-sandbox --headless --ozone-platform=headless --ozone-override-screen-size=1600,1000 checks/remote-primary-desktop.cjs
  else
    PATH="$temp/gui-loss-bin:$PATH" xvfb-run -a node_modules/.bin/electron --no-sandbox checks/remote-primary-desktop.cjs
  fi
fi
if [[ "${UWA_PINNED_GUI:-0}" == 1 ]]; then
  # Reconcile the tombstoned old key after the entire remote daemon restarts
  # and even after restoring the exact old Git revision in this disposable repo.
  test -s "$temp/gui-before-ack"
  node cli.cjs service stop --ssh uwa-ci >/dev/null
  node cli.cjs service start --ssh uwa-ci >/dev/null
  old_key=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["key"])' "$temp/gui-before-ack")
  old_binding=$(python3 -c 'import json,sys;print(json.dumps(json.load(open(sys.argv[1]))["binding"]))' "$temp/gui-before-ack")
  old_base=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["binding"]["base"])' "$temp/gui-before-ack")
  git -C "$primary_root" reset --hard "$old_base" >/dev/null
  node cli.cjs session enqueue "$primary_id" --bot "$bot" --body GUI_LOST_BEFORE --key "$old_key" --binding-json="$old_binding" --ssh uwa-ci-alias --node "$remote_node" > "$temp/late-rejected"
  if node cli.cjs session enqueue "$primary_id" --bot "$bot" --body GUI_LOST_BEFORE --key "$old_key" --binding-json="$old_binding" --ssh uwa-ci-2 --node "$remote_node" > "$temp/late-wrong-node"; then
    echo "Wrong node accepted replay of rejected old key"; exit 1
  fi
  python3 - "$temp" "$primary_root" <<'PYCODE'
import json,sys
from pathlib import Path
p=Path(sys.argv[1]);r=json.loads((p/"late-rejected").read_text())["result"]
assert r["state"]=="rejected" and r["taskId"] is None
assert r["requestKey"]==json.loads((p/"gui-before-ack").read_text())["key"]
lines=(Path(sys.argv[2])/"gui-order").read_text().splitlines()
assert lines.count("start:GUI_LOST_BEFORE")==1,lines
PYCODE
  echo "PASS real SSH lost-before-admission negative receipt survives daemon restart, restored old Git, late exact-key replay and wrong-node rejection"
  # The real remote independent context survives daemon restart and its
  # transcript remains scoped even though both nodes share a Bot ID/root.
  remote_task=$(cat "$temp/gui-task-ack")
  node cli.cjs session view "$remote_task" --bot "$bot" --binding-json="$old_binding" --ssh uwa-ci-alias --node "$remote_node" > "$temp/remote-task-restart"
  node cli.cjs session view "$primary_id" --bot "$bot" --binding-json="$old_binding" --ssh uwa-ci --node "$remote_node" > "$temp/remote-main-unchanged"
  if node cli.cjs session view "$remote_task" --bot "$bot" --binding-json="$old_binding" --ssh uwa-ci-2 --node "$remote_node" > "$temp/remote-task-wrong-node"; then
    echo "Wrong node accepted task view"; exit 1
  fi
  initial_binding=$(python3 -c 'import json,sys;print(json.dumps(json.load(open(sys.argv[1]))["binding1"]))' "$temp/remote-primary-desktop.json")
  initial_base=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["binding1"]["base"])' "$temp/remote-primary-desktop.json")
  node cli.cjs session task-create "$primary_id" --bot "$bot" --binding-json="$initial_binding" --key stale-create-real --ssh uwa-ci --node "$remote_node" > "$temp/remote-task-rejected"
  git -C "$primary_root" reset --hard "$initial_base" >/dev/null
  node cli.cjs session task-create "$primary_id" --bot "$bot" --binding-json="$initial_binding" --key stale-create-real --ssh uwa-ci-alias --node "$remote_node" > "$temp/remote-task-late-rejected"
  node cli.cjs session catalog --binding-json="$initial_binding" --ssh uwa-ci --node "$remote_node" > "$temp/remote-task-catalog-restored"
  git -C "$primary_root" reset --hard "$old_base" >/dev/null
  python3 - "$temp" "$remote_task" "$primary_id" <<'PYCODE'
import sys,json
from pathlib import Path
p=Path(sys.argv[1]);result=lambda n:json.loads((p/n).read_text())["result"]
task=result("remote-task-restart");main=result("remote-main-unchanged")
assert task["id"]==sys.argv[2] and task["primaryId"]==sys.argv[3] and task["kind"]=="task"
assert [x["body"] for x in task["turns"]]==["GUI_TASK_ONE","GUI_TASK_HOLD","GUI_TASK_TWO"]
assert [x["state"] for x in task["turns"]]==["completed","cancelled","completed"]
assert all(x["origin"]=="desktop-remote-task" for x in task["turns"]) and not task["messages"]
assert not any(x["body"].startswith("GUI_TASK") for x in main["turns"])
assert result("remote-task-rejected")==result("remote-task-late-rejected")
assert result("remote-task-rejected")["state"]=="rejected"
bot=next(x for x in result("remote-task-catalog-restored")["bots"] if x["primaryId"]==sys.argv[3])
assert [x["id"] for x in bot["tasks"]]==[sys.argv[2]]
PYCODE
  echo "PASS actual remote task catalog/transcript after daemon restart, wrong-node refusal, stale create tombstone survives Git restoration"
fi
node cli.cjs service stop --ssh uwa-ci-2 >/dev/null
python3 - "$temp" "$primary_root" "$remote_node" "$remote_node2" <<'PYCODE'
import sys,json
from pathlib import Path
p=Path(sys.argv[1])
def result(n):return json.loads((p/n).read_text())["result"]
a=result("primary-first")
assert a==result("primary-alias")
assert a["nodeId"]==sys.argv[3]
assert a["id"]==result("primary-receipts")["id"]==result("primary-after-restart")["id"]
assert result("primary-node2") == result("primary-node2-after")
assert result("primary-node2")["nodeId"]==sys.argv[4]
assert result("primary-node2")["id"]!=a["id"]
local=json.loads((p/"primary-local").read_text())
assert local["id"]!=a["id"] and local["nodeId"]!=a["nodeId"]
sent=result("primary-send")
assert sent["id"]==result("primary-send-final")["id"]==result("primary-send-retry")["id"]==(p/"primary-lost-ack").read_text()
assert result("primary-send-final")["state"]=="completed"
view=result("primary-receipts")
assert [m["result"] for m in view["messages"]]==["REMOTE_REPLY_first","REMOTE_REPLY_second"]
assert all(m["primarySessionId"]==a["id"] and m["senderTaskId"]==sent["id"] and m["taskId"] for m in view["messages"])
assert len({m["taskId"] for m in view["messages"]})==2
assert view==result("primary-after-restart")
assert (Path(sys.argv[2])/"primary-order").read_text()=="busy-start\nbusy-end\nfirst\nsecond\n"
PYCODE
echo "PASS: actual verified remote primary lookup, pinned start, same-node peer FIFO, receipt linkage, alias/restart dedup, same-root/same-ID cross-node isolation"

source checks/peer-ssh-scenario.sh

cat > "$temp/bin/opencode" <<'EOF'
#!/usr/bin/env node
const fs=require("node:fs");
let prompt="";
process.stdin.setEncoding("utf8").on("data",v=>prompt+=v).on("end",()=>{
  if(!prompt.includes("Write proof.txt")) process.exit(2);
  const write=()=>{
    fs.appendFileSync("proof.txt","remote verified\n");
    console.log(JSON.stringify({type:"text",sessionID:"remote-worker",part:{text:"B wrote proof.txt"}}));
  };
  if(prompt.includes("after wait")) {
    console.log(JSON.stringify({type:"text",part:{text:"B waiting"}}));
    setTimeout(write,60000);
  } else write();
});
EOF
chmod 700 "$temp/bin/opencode"
mkdir "$temp/local-bin" "$temp/local-project"
local_state="$temp/local-state"
cat > "$temp/local-bin/opencode" <<'EOF'
#!/usr/bin/env node
const {execFileSync}=require("node:child_process");
const run=(args)=>JSON.parse(execFileSync("uwa",args,{encoding:"utf8",maxBuffer:4*1024*1024}));
let prompt="";
process.stdin.setEncoding("utf8").on("data",s=>prompt+=s).on("end",()=>{
  const proxy=run(["bot","discover"]).find(x=>x.name==="Remote-B");
  if(!proxy?.remote) process.exit(2);
  const check=["node","-e","if(require('fs').readFileSync('proof.txt','utf8')!=='remote verified\\n')process.exit(9)"];
  const delegation=run(["delegate","create",proxy.id,"--body",prompt.includes("Cancel remote")?"Write proof.txt after wait":"Write proof.txt","--key","remote-once","--check-json",JSON.stringify(check)]);
  if(delegation.remoteBinding.target || delegation.remoteBinding.port) process.exit(3);
  let result;
  try { result=run(["delegate","wait",delegation.id]); }
  catch(error) {
    const final=run(["delegate","get",delegation.id]);
    console.log(JSON.stringify({type:"text",part:{text:"A saw remote "+final.state}}));
    return;
  }
  if(result.state!=="completed" || result.result.nodeId!==proxy.nodeId || result.result.checkExitCode!==0 || !result.result.diff.includes("remote verified")) process.exit(4);
  console.log(JSON.stringify({type:"text",part:{text:"A verified remote B: "+result.result.base+" "+result.result.diffSha256}}));
});
EOF
chmod 700 "$temp/local-bin/opencode"
cat > "$temp/local-bin/ssh" <<'EOF'
#!/usr/bin/env node
const fs=require("node:fs"), {spawnSync}=require("node:child_process");
const input=fs.readFileSync(0);
const q=JSON.parse(input);
const result=spawnSync("/usr/bin/ssh",process.argv.slice(2),{input,maxBuffer:4*1024*1024});
if(q.method==="rpc" && q.argv?.[0]==="worker" && q.argv?.[1]==="start" && result.status===0 && !fs.existsSync(process.env.UWA_LOST_ACK_MARKER)) {
  fs.writeFileSync(process.env.UWA_LOST_ACK_MARKER,"discarded after remote reply");
  process.stderr.write("fixture disconnect before acknowledgement\n");
  process.exit(255);
}
process.stdout.write(result.stdout||"");
process.stderr.write(result.stderr||"");
process.exit(result.status??1);
EOF
chmod 700 "$temp/local-bin/ssh"
export UWA_STATE_DIR="$local_state"
export UWA_LOST_ACK_MARKER="$temp/lost-ack"
export PATH="$temp/local-bin:$PATH"
# Pin and validate remote node and baseline before any delegation.
node cli.cjs bot bind "$bot" --name Remote-B --ssh uwa-ci --root "$repo" --base "$base" > "$temp/proxy"
# Probe only the explicitly bound node; identical canonical paths on distinct
# nodes retain distinct workspace/revision identities.
node cli.cjs node list > "$temp/nodes-unprobed"
node cli.cjs node list --probe > "$temp/nodes-probed"
node cli.cjs node info > "$temp/local-info"
node cli.cjs node info --ssh uwa-ci --node "$remote_node" > "$temp/remote-info"
node cli.cjs workspace list > "$temp/workspaces"
node cli.cjs workspace inspect --root "$repo" --ssh uwa-ci --node "$remote_node" > "$temp/remote-workspace"
node cli.cjs workspace inspect --root "$repo" > "$temp/local-workspace"
node cli.cjs workspace read --root "$repo" --base "$base" --path README --ssh uwa-ci --node "$remote_node" > "$temp/remote-read"
node cli.cjs workspace status --root "$repo" --base "$base" --ssh uwa-ci --node "$remote_node" > "$temp/remote-status"
ln -s "$temp/client-key" "$repo/outside-link"
if node cli.cjs workspace read --root "$repo" --base "$base" --path outside-link --ssh uwa-ci --node "$remote_node" > "$temp/workspace-denied"; then
  echo "Workspace symlink escape was not rejected"; exit 1
fi
rm "$repo/outside-link"
grep -q 'outside pinned workspace' "$temp/workspace-denied"
if node cli.cjs workspace read --root "$repo" --base 0000000000000000000000000000000000000000 --path README --ssh uwa-ci --node "$remote_node" > "$temp/workspace-stale"; then
  echo "Workspace stale base was not rejected"; exit 1
fi
grep -q 'Git base changed' "$temp/workspace-stale"
python3 - "$temp" "$base" "$remote_node" <<'PYCODE'
import json,sys,hashlib
from pathlib import Path
p=Path(sys.argv[1])
base,node=sys.argv[2:]
def load(name): return json.loads((p/name).read_text())
a,b=load("nodes-unprobed"),load("nodes-probed")
assert len(a)==len(b)==2
assert a[1]["status"]=="unverified" and b[1]["status"]=="reachable"
assert b[1]["nodeId"]==node==b[1]["resources"]["nodeId"]
for info in (load("local-info"),load("remote-info")["result"]):
    assert info["cpu"]["available"]>=1 and info["memory"]["osTotalBytes"]>0
    assert info["gpu"]["status"] in ("reported","unknown")
r,l=load("remote-workspace")["result"],load("local-workspace")
assert r["root"]==l["root"] and r["base"]==l["base"]==base
assert r["nodeId"]!=l["nodeId"] and r["workspaceKey"]!=l["workspaceKey"] and r["revisionKey"]!=l["revisionKey"]
assert load("workspaces")[0]["workspaceKey"]==r["workspaceKey"]
read=load("remote-read")["result"]
assert read["workspaceKey"]==r["workspaceKey"] and read["body"]=="original\n"
assert read["version"]==hashlib.sha256(read["body"].encode()).hexdigest()
assert load("remote-status")["result"]["status"]==""
PYCODE
echo "PASS: pinned node resources and workspace reads/status, identical path on distinct nodes, wrong base and out-of-root symlink rejected"
if node cli.cjs bot bind "$bot" --name WrongBase --ssh uwa-ci --root "$repo" --base 0000000000000000000000000000000000000000 > "$temp/wrong-base"; then
  echo "Wrong base was not rejected"; exit 1
fi
grep -q 'pinned base' "$temp/wrong-base"
if node cli.cjs worker get nonexistent --ssh uwa-ci --node wrong-node > "$temp/wrong-node"; then
  echo "Wrong node was not rejected"; exit 1
fi
grep -q 'identity mismatch' "$temp/wrong-node"
node cli.cjs bot create --name Local-A --engine opencode > "$temp/parent"
parent=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["id"])' "$temp/parent")
check=$(node -p 'JSON.stringify(["node","-e","if(require(\x27fs\x27).readFileSync(\x27proof.txt\x27,\x27utf8\x27)!==\x27remote verified\\n\x27)process.exit(9)"])')
node cli.cjs bot start "$parent" --root "$temp/local-project" --prompt 'Delegate to remote B' --background --allow-delegation --verify-json "$check" > "$temp/parent-task"
local_task=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["id"])' "$temp/parent-task")
for i in $(seq 1 80); do
  node cli.cjs task get "$local_task" > "$temp/parent-final"
  if grep -q '"state":"completed"' "$temp/parent-final"; then break; fi
  if grep -q '"state":"failed"' "$temp/parent-final"; then cat "$temp/parent-final"; break; fi
  sleep .25
done
node cli.cjs delegate list > "$temp/delegation-result"
remote_job=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))[0]["id"])' "$temp/delegation-result")
node cli.cjs worker get "$remote_job" --ssh uwa-ci --node "$remote_node" > "$temp/remote-job"
node cli.cjs task events "$local_task" > "$temp/parent-events"
python3 - "$temp" "$base" "$remote_node" <<'PYCODE'
import hashlib,json
from pathlib import Path
import sys
p=Path(sys.argv[1])
base,node=sys.argv[2:]
parent=json.loads((p/"parent-final").read_text())
d=json.loads((p/"delegation-result").read_text())
remote=json.loads((p/"remote-job").read_text())
events=json.loads((p/"parent-events").read_text())["events"]
assert parent["state"]=="completed"
assert len(d)==1 and d[0]["state"]=="completed",d
r=d[0]["result"]
assert r["nodeId"]==node==remote["nodeId"] and r["base"]==base
assert remote["result"]["id"]==d[0]["id"]==r["remoteJobId"]
assert r["workerExitCode"]==r["checkExitCode"]==0
assert r["diffSha256"]==hashlib.sha256(r["diff"].encode()).hexdigest()
assert "remote verified" in r["diff"]
assert "A verified remote B:" in "".join(x["event"].get("text","") for x in events)
assert (Path(r["workspace"])/"proof.txt").read_text()=="remote verified\n"
assert not (p/"home/remote git project/proof.txt").exists()
assert not (p/"local-project/proof.txt").exists()
assert (p/"lost-ack").exists()
assert len(list((p/"home/.uwa/service/delegated-workspaces").iterdir()))==1
PYCODE
test "$(git -C "$repo" rev-parse HEAD)" = "$base"
test -z "$(git -C "$repo" status --porcelain)"
echo "PASS: automatic A→remote B→A, lost SSH acknowledgement reconciled, pinned node/base, verified diff and independent clone"
# Remote delegation cancellation must reach a confirmed terminal state, not
# infer success from a closed SSH subprocess.
node cli.cjs bot start "$parent" --root "$temp/local-project" --prompt 'Cancel remote' --background --allow-delegation --verify-json "$check" > "$temp/parent-cancel"
local_task=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["id"])' "$temp/parent-cancel")
for i in $(seq 1 70); do
  node cli.cjs delegate list > "$temp/delegations-cancel"
  remote_job=$(python3 -c 'import json,sys;print(next((x["id"] for x in json.load(open(sys.argv[1])) if x["parentTaskId"]==sys.argv[2]),""))' "$temp/delegations-cancel" "$local_task")
  if [[ -n "$remote_job" ]] && node cli.cjs worker get "$remote_job" --ssh uwa-ci --node "$remote_node" > "$temp/cancel-job"; then
    if python3 -c 'import json,sys;assert json.load(open(sys.argv[1]))["result"]["childTaskId"]' "$temp/cancel-job" 2>/dev/null; then break; fi
  fi
  sleep .2
done
test -n "$remote_job"
node cli.cjs delegate cancel "$remote_job" > "$temp/delegation-cancel"
for i in $(seq 1 60); do
  node cli.cjs delegate get "$remote_job" > "$temp/cancel-delegation-final"
  if grep -q '"state":"cancelled"' "$temp/cancel-delegation-final"; then break; fi
  sleep .2
done
node cli.cjs worker get "$remote_job" --ssh uwa-ci --node "$remote_node" > "$temp/cancel-job-final"
python3 - "$temp" <<'PYCODE'
import json,sys
from pathlib import Path
p=Path(sys.argv[1])
a=json.loads((p/"cancel-delegation-final").read_text())
b=json.loads((p/"cancel-job-final").read_text())
assert a["state"]==b["result"]["state"]=="cancelled"
assert not any((work/"proof.txt").exists() for work in (p/"home/.uwa/service/delegated-workspaces").iterdir() if work.name.startswith(a["id"]))
PYCODE
for i in $(seq 1 40); do
  node cli.cjs task get "$local_task" > "$temp/parent-cancel-final"
  grep -q '"state":"completed"' "$temp/parent-cancel-final" && break
  sleep .2
done
# Changing the bound Git baseline after binding must fail without launching
# another worker or altering the original workspace.
printf 'next baseline\n' >> "$repo/README"
git -C "$repo" add README
git -C "$repo" -c user.name=Fixture -c user.email=fixture@example.invalid commit -qm changed
node cli.cjs bot start "$parent" --root "$temp/local-project" --prompt 'Stale remote base' --background --allow-delegation --verify-json "$check" > "$temp/parent-stale"
local_task=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["id"])' "$temp/parent-stale")
for i in $(seq 1 60); do
  node cli.cjs task get "$local_task" > "$temp/parent-stale-final"
  grep -q '"state":"completed"' "$temp/parent-stale-final" && break
  sleep .2
done
node cli.cjs delegate list > "$temp/stale-delegations"
python3 - "$temp" "$local_task" <<'PYCODE'
import json,sys
from pathlib import Path
p=Path(sys.argv[1])
row=next(x for x in json.loads((p/"stale-delegations").read_text()) if x["parentTaskId"]==sys.argv[2])
assert row["state"]=="failed" and "base changed" in row["error"],row
assert len(list((p/"home/.uwa/service/delegated-workspaces").iterdir()))==2
PYCODE
test -z "$(git -C "$repo" status --porcelain)"
node cli.cjs service stop
node cli.cjs service stop --ssh uwa-ci
echo "PASS: remote delegated cancellation confirmed and stale base rejected without extra worker"

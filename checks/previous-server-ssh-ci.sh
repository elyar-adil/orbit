#!/usr/bin/env bash
# Read-only authenticated predecessor proof of exact published 2.0.18,
# using disposable owner-local SSH account and fixture keys. Never upgrade.
set -Eeuo pipefail
cd "$(dirname "$0")/.."
trap 'echo "prior Server proof failed at line $LINENO" >&2' ERR
temp=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/uwa-prior-proof.XXXXXX")
pid=
cleanup(){
  if [[ -f "$temp/client" && -f "$temp/old/cli.cjs" ]]; then
    UWA_SSH_CONFIG="$temp/client" node "$temp/old/cli.cjs" service stop --ssh uwa-ci >/dev/null 2>&1 || \
      HOME="$temp/home" UWA_STATE_DIR="$temp/home/.uwa/service" node "$temp/old/cli.cjs" service stop >/dev/null 2>&1 || true
  fi
  if [[ -n "$pid" ]]; then kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; fi
  rm -rf "$temp"
}
trap cleanup EXIT
mkdir "$temp/old"
old_revision=b8b9f27ce16cf236fa45714e2c53822da18e785d
if [[ "${UWA_RECOVERY_EXACT_PREVIOUS:-0}" == 1 ]]; then
  old_revision="${UWA_RECOVERY_PREVIOUS_REVISION:-17a5ff872d0712bb0c2a4a1b4cffc86d627e08fb}"
  [[ "$old_revision" =~ ^[a-f0-9]{40}$ ]] || exit 1
fi
git archive "$old_revision" | tar -x -C "$temp/old"
mkdir -m 700 "$temp/home" "$temp/bin"
ln -s "$(command -v node)" "$temp/bin/node"
printf 'export PATH=%q:$PATH\n' "$temp/bin" > "$temp/home/.profile"
cat > "$temp/bin/opencode" <<'FIXTURE'
#!/usr/bin/env node
let text="";process.stdin.setEncoding("utf8").on("data",s=>text+=s).on("end",()=>{
  console.log(JSON.stringify({type:"text",sessionID:"prior-fixture",part:{text:"OLD_COMPAT_"+(text.includes("LONG_FIXTURE")?"STOP":text.includes("OLD_GUI_COMPAT")?"GUI_DONE":"DONE")}}));
  if(text.includes("LONG_FIXTURE"))setTimeout(()=>{},30000);
});
FIXTURE
chmod 700 "$temp/bin/opencode"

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
export UWA_SSH_CONFIG="$temp/client"
export UWA_STATE_DIR="$temp/client-state"
node "$temp/old/cli.cjs" service start --ssh uwa-ci > "$temp/start"
# Independent fixture owner access to the actual private remote account;
# not trust-on-first-use of a key in an untrusted reply.
HOME="$temp/home" UWA_STATE_DIR="$temp/home/.uwa/service" node "$temp/old/cli.cjs" server key > "$temp/key"
remote_node=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["nodeId"])' "$temp/key")
fingerprint=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["fingerprint"])' "$temp/key")
node "$temp/old/cli.cjs" server trust --ssh uwa-ci --node "$remote_node" --fingerprint "$fingerprint" > "$temp/pin"
node "$temp/old/cli.cjs" service status --ssh uwa-ci > "$temp/before"
find "$temp/home/.uwa/remote-runtime" -type f -exec sha256sum '{}' ';' | sort > "$temp/hashes-before"
# The ordinary current-runtime channel must still fail; only the explicitly
# selected previous-status route proves the old runtime without application
# messages or writes. Wrong node/key likewise never returns prior status.
if node cli.cjs server status --ssh uwa-ci --node "$remote_node" > "$temp/normal"; then
  echo "Current runtime channel silently downgraded"; exit 1
fi
if [[ "${UWA_RECOVERY_EXACT_PREVIOUS:-0}" == 1 ]]; then
  # The immediate unpublished source's actual daemon and full runtime are
  # installed from its exact archive, without reusing the 2.0.18 compatibility
  # route. The next runtime must explicitly fail rather than replace it.
  node - "$temp" "$remote_node" <<'NODE'
const fs=require("node:fs"),path=require("node:path"),assert=require("node:assert/strict"),{execFileSync}=require("node:child_process");
const [dir,nodeId]=process.argv.slice(2),read=f=>JSON.parse(fs.readFileSync(path.join(dir,f),"utf8"));
const channel=require("./remote-channel.cjs"),runtime=require("./remote-daemon.cjs").runtimeFingerprint(),backend=require("./backend.cjs");
const oldRuntime=read("start").runtime,pin=read("pin"),repo=path.join(dir,"old-current-repo");
fs.mkdirSync(repo);execFileSync("git",["-C",repo,"init","-q","--initial-branch=main"]);execFileSync("git",["-C",repo,"-c","user.name=Fixture","-c","user.email=fixture@example.invalid","commit","--allow-empty","-qm","base"]);
const binding={nodeId,root:repo,repoRoot:repo,base:execFileSync("git",["-C",repo,"rev-parse","HEAD"],{encoding:"utf8"}).trim(),branch:"main"};
const expectedServer={nodeId,fingerprint:pin.fingerprint,created:pin.created,runtime};
const call=(op,extra={})=>backend.request({op,target:"uwa-ci",root:repo,binding,serverRequired:true,expectedServer,...extra});
(async()=>{
  assert.notEqual(runtime,oldRuntime);
  const status=await call("remoteServerStatus");assert.equal(status.state,"degraded");assert.match(status.error,/runtime|integrity|version/i);assert(!status.recoveryTransient);
  await assert.rejects(call("remotePrimaryCatalog"),/SSH_RECOVERY_STOP:.*(?:runtime|integrity|version)/i);
  await assert.rejects(call("remotePrimaryView",{primaryId:"fixture",botId:"fixture"}),/SSH_RECOVERY_STOP:.*(?:runtime|integrity|version)/i);
  await assert.rejects(call("remotePeerOutbox",{routeId:"fixture-only",before:"latest"}),/runtime|integrity|version/i);
  await assert.rejects(call("remoteMaintenanceCandidateStatus",{expectedFingerprint:pin.fingerprint,expectedRuntime:runtime,
    epochId:"00000000-0000-0000-0000-000000000000"}),/runtime|integrity|version/i);
  await assert.rejects(call("remoteTaskStateHistory",{sessionId:"fixture",botId:"fixture",taskId:"fixture",before:null}),/runtime|integrity|version/i);
  assert.equal(channel.stats.requests,0);assert.equal(channel.stats.proofs,0);
  await assert.rejects(channel.probeKnownPredecessor(pin),/runtime|integrity|version/i);
  console.log("PASS actual exact immediate prior source daemon refuses new current recovery before application payload; explicit 2.0.18 mode cannot match it");
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>channel.closeAll());
NODE
  node "$temp/old/cli.cjs" service status --ssh uwa-ci > "$temp/after"
  find "$temp/home/.uwa/remote-runtime" -type f -exec sha256sum '{}' ';' | sort > "$temp/hashes-after"
  cmp "$temp/hashes-before" "$temp/hashes-after"
  test ! -e "$temp/home/.uwa/remote-upgrade.json"
  test ! -e "$temp/home/.uwa/remote-runtime.previous"
  python3 - "$temp" <<'PY2'
import json,sys
from pathlib import Path
p=Path(sys.argv[1]); a,b=[json.loads((p/x).read_text()) for x in ("before","after")]
assert a["pid"]==b["pid"] and a["runtime"]==b["runtime"] and a["active"]==b["active"]
PY2
  echo "PASS exact prior source runtime hashes, daemon PID and active count unchanged; no upgrade"
  exit 0
fi
node cli.cjs server previous-status --ssh uwa-ci --node "$remote_node" > "$temp/proof"
node - "$temp" "$remote_node" <<'NODE'
const fs=require("node:fs"),path=require("node:path"),assert=require("node:assert/strict"),crypto=require("node:crypto");
const [root,nodeId]=process.argv.slice(2),read=f=>JSON.parse(fs.readFileSync(path.join(root,f),"utf8"));
const prior=require("./remote-daemon.cjs").PRIOR_218;
const current=require("./remote-daemon.cjs").runtimeFingerprint();
assert.notEqual(current,prior.runtime);assert.equal(read("start").runtime,prior.runtime);
assert.deepEqual(read("proof"),{state:"verified-predecessor",nodeId,version:"2.0.18",runtime:prior.runtime,active:0,upgradeSupported:false,quiescenceVerified:false});
const channel=require("./remote-channel.cjs"),identity=require("./server-identity.cjs");
const pin=read("pin"),pair=crypto.generateKeyPairSync("ed25519"),publicKey=pair.publicKey.export({format:"pem",type:"spki"});
(async()=>{
  const priorStats=channel.stats.requests;
  await assert.rejects(channel.probeKnownPredecessor({...pin,publicKey,fingerprint:identity.fingerprint(publicKey)}),/signature|mismatch/);
  await assert.rejects(channel.probeKnownPredecessor({...pin,nodeId:crypto.randomUUID()}),/identity|mismatch|refused/);
  assert.equal(channel.stats.requests,priorStats,"no application payload before valid pin");
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>channel.closeAll());
NODE
node "$temp/old/cli.cjs" service status --ssh uwa-ci > "$temp/after"
find "$temp/home/.uwa/remote-runtime" -type f -exec sha256sum '{}' ';' | sort > "$temp/hashes-after"
cmp "$temp/hashes-before" "$temp/hashes-after"
test ! -e "$temp/home/.uwa/remote-upgrade.json"
test ! -e "$temp/home/.uwa/remote-runtime.previous"
python3 - "$temp" <<'PY2'
import json,sys
from pathlib import Path
root=Path(sys.argv[1])
a,b=[json.loads((root/x).read_text()) for x in ("before","after")]
assert a["pid"]==b["pid"] and a["runtime"]==b["runtime"] and a["active"]==b["active"]
PY2
echo "PASS actual SSH exact published 2.0.18 pinned predecessor proof, no downgrade, wrong node/key refused before payload, daemon PID/runtime unchanged, no maintenance mutation"
# Separate, deliberately non-production negative control. A journal marker
# blocks NEW old bootstrap sessions but does not fence a channel authenticated
# before the marker. Never treat the predecessor's active==0 as exclusivity.
repo="$temp/home/race-repo"
mkdir "$repo"
git -C "$repo" init -q --initial-branch=main
git -C "$repo" -c user.name=Fixture -c user.email=fixture@example.invalid commit --allow-empty -qm race
node "$temp/old/cli.cjs" bot create --name RaceFixture --engine opencode --inbox-root "$repo" --ssh uwa-ci > "$temp/race-bot"
bot=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["result"]["id"])' "$temp/race-bot")
node "$temp/old/cli.cjs" session primary "$bot" --root "$repo" --ssh uwa-ci --node "$remote_node" > "$temp/race-primary"
node - "$temp" "$remote_node" "$repo" "$bot" <<'NODE'
const fs=require("node:fs"),path=require("node:path"),assert=require("node:assert/strict"),{execFileSync}=require("node:child_process");
const [root,nodeId,repo,botId]=process.argv.slice(2),read=f=>JSON.parse(fs.readFileSync(path.join(root,f),"utf8"));
const oldChannel=require(path.join(root,"old","remote-channel.cjs")),oldCli=path.join(root,"old","cli.cjs");
const pin=read("pin"),primary=read("race-primary").result;
const binding={nodeId,root:repo,repoRoot:repo,branch:"main",base:execFileSync("git",["-C",repo,"rev-parse","HEAD"],{encoding:"utf8"}).trim()};
const journal=path.join(root,"home",".uwa","remote-upgrade.json");
(async()=>{
  const status=await oldChannel.request(pin,"server.status",{});
  assert.equal(status.active,0);
  assert.equal(oldChannel.stats.proofs,1);
  // Marker only: NEVER call upgrade, exchange runtime dirs, or stop a task.
  // Exclusive create prevents overwriting any pre-existing fixture state.
  fs.writeFileSync(journal,JSON.stringify({fixtureOnly:true}),{mode:0o600,flag:"wx"});
  let withdrawn=false,queued;
  try{
    assert.throws(()=>execFileSync(process.execPath,[oldCli,"server","status","--ssh","uwa-ci","--node",nodeId],{encoding:"utf8",timeout:30000}),
      e=>/maintenance is incomplete/.test(e.stdout?.toString()||""));
    const data={binding,id:primary.id,botId,key:"old-channel-marker-race",body:"FIXTURE MUST NEVER EXECUTE"};
    queued=await oldChannel.request(pin,"primary.queueEnqueue",data);
    assert.equal(queued.state,"pending","the old preauthenticated channel can still admit work while journal exists");
    assert.equal(queued.taskId,null);
    assert.equal(oldChannel.stats.proofs,1,"must use the channel authenticated before marker");
    assert.deepEqual(await oldChannel.request(pin,"primary.queueEnqueue",data),queued);
    const result=await oldChannel.request(pin,"primary.queueWithdraw",{binding,id:primary.id,botId,queueId:queued.id});
    assert.equal(result.state,"withdrawn");
    assert.equal(result.taskId,null);
    withdrawn=true;
  }finally{
    oldChannel.closeAll();
    // On an unexpected assertion, keep the marker so the disposable queued
    // fixture cannot be dispatched. Explicit cleanup handles its processes.
    if(withdrawn)fs.unlinkSync(journal);
  }
  console.log("PASS negative control: exact old preauthenticated channel bypasses journal admission fence; upgrade remains unsupported");
})().catch(e=>{console.error(e.message);process.exitCode=1}).finally(()=>oldChannel.closeAll());
NODE

# Explicit compatibility does not install, change the runtime, transfer keys,
# or use the maintenance marker. Test only the exact published old operations.
node - "$temp" "$remote_node" "$repo" "$bot" <<'NODE'
const fs=require("node:fs"),path=require("node:path"),assert=require("node:assert/strict"),{execFileSync}=require("node:child_process");
const [root,nodeId,repo,botId]=process.argv.slice(2),read=f=>JSON.parse(fs.readFileSync(path.join(root,f),"utf8"));
const backend=require("./backend.cjs"),channel=require("./remote-channel.cjs"),prior=require("./remote-daemon.cjs").PRIOR_218;
const primaryId=read("race-primary").result.id;
const binding={nodeId,root:repo,repoRoot:repo,branch:"main",base:execFileSync("git",["-C",repo,"rev-parse","HEAD"],{encoding:"utf8"}).trim()};
const request=(op,extra={})=>backend.request({op,target:"uwa-ci",root:repo,binding,serverRequired:true,...extra});
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function wait(check){const end=Date.now()+30000;while(Date.now()<end){const r=await check();if(r)return r;await pause(200)}throw Error("Timed out waiting for exact old primary task");}
(async()=>{
  assert.equal((await request("remoteServerStatus")).state,"degraded");
  await assert.rejects(request("remotePrimaryCatalog"),/runtime|integrity|version/i);
  await assert.rejects(request("remoteServerPreviousEnable"),/Explicit exact pinned/);
  const status=await request("remoteServerPreviousEnable",{authorized:true});
  assert.equal(status.state,"previous-ready");
  assert.equal(status.status.runtime,prior.runtime);assert.equal(status.peerRoutes,false);
  assert.deepEqual(status.capabilities,prior.capabilities);
  const expectedServer={...status.pin,runtime:require("./remote-daemon.cjs").runtimeFingerprint()};
  const framesBefore=channel.stats.requests;
  await assert.rejects(request("remoteServerStatus",{expectedServer}),/Expected current Server/);
  await assert.rejects(request("remotePrimaryCatalog",{expectedServer}),/Expected current Server/);
  await assert.rejects(request("remotePeerOutbox",{expectedServer,routeId:"fixture-only",before:"latest"}),/Expected current Server/);
  await assert.rejects(request("remoteMaintenanceCandidateStatus",{expectedServer,expectedFingerprint:status.pin.fingerprint,
    expectedRuntime:expectedServer.runtime,epochId:"00000000-0000-0000-0000-000000000000"}),/Expected current Server/);
  await assert.rejects(request("remoteTaskStateHistory",{expectedServer,sessionId:primaryId,botId,taskId:"fixture",before:null}),/Expected current Server/);
  assert.equal(channel.stats.requests,framesBefore,"guarded current-mode recovery never uses explicit predecessor transport");
  const changed={...binding,base:"0".repeat(40)};
  assert.equal((await request("remoteServerStatus",{binding:changed})).state,"degraded","selection scoped to exact revision");
  await assert.rejects(request("remotePrimaryCatalog",{binding:changed}),/runtime|integrity|version/i);
  await assert.rejects(channel.requestKnownPredecessor(read("pin"),"peer.desktopRoutes",{binding}),/old primary operation/);
  await assert.rejects(channel.requestKnownPredecessor(read("pin"),"peer.desktopOutbox",{binding,routeId:"fixture-only",before:"latest"}),/old primary operation/);
  await assert.rejects(channel.requestKnownPredecessor(read("pin"),"maintenance.candidateStatus",{}),/old primary operation/);
  await assert.rejects(channel.requestKnownPredecessor(read("pin"),"primary.taskStateHistory",{binding,sessionId:primaryId,botId,taskId:"fixture",before:null}),/old primary operation/);
  const catalog=await request("remotePrimaryCatalog");
  assert(catalog.bots.some(b=>b.id===botId&&b.primaryId===primaryId));
  const view=()=>request("remotePrimaryView",{botId,primaryId});
  const oldView=await view();assert.equal(oldView.id,primaryId);assert(!Object.hasOwn(oldView,"incomingQueue"));
  // Exact old protocol and capability set are unchanged; a smaller internal
  // client budget drives real pinned rollover without negotiating any fallback.
  const limited=channel.createRequester(2),pin=read("pin"),proofs=channel.stats.proofs,frames=channel.stats.requests;
  assert.equal((await limited.requestKnownPredecessor(pin,"server.status",{})).runtime,prior.runtime);
  assert.equal((await limited.requestKnownPredecessor(pin,"primary.desktopView",{binding,id:primaryId,botId})).id,primaryId);
  const rolled=await limited.requestKnownPredecessor(pin,"primary.desktopTaskCreate",{binding,id:primaryId,botId,key:"previous-compat-rollover"});
  assert.equal(rolled.state,"created");assert.equal(channel.stats.proofs-proofs,2);assert.equal(channel.stats.requests-frames,3);
  assert((await limited.requestKnownPredecessor(pin,"primary.desktopCatalog",{binding})).bots.find(b=>b.primaryId===primaryId).tasks.some(t=>t.id===rolled.id));
  await assert.rejects(limited.requestKnownPredecessor(pin,"peer.desktopRoutes",{binding}),/old primary operation/);
  console.log("PASS exact old Server explicit compatibility budget rollover, two proofs, three original frames, durable task once");
  await assert.rejects(request("remotePeerRoutes"),/disabled in explicit/);
  await assert.rejects(request("remoteServerUpgrade",{authorized:true}),/offline maintenance/);
  await assert.rejects(request("remoteServerInstall",{authorized:true}),/first-install/);
  const created=await request("remoteTaskCreate",{primaryId,botId,requestKey:"previous-compat-independent"});
  assert(created.id&&created.id!==primaryId);
  const again=await request("remoteTaskCreate",{primaryId,botId,requestKey:"previous-compat-independent"});
  assert.equal(created.id,again.id);
  // All normal desktop RPCs use the exact authenticated predecessor.
  const one=await request("remotePrimaryEnqueue",{primaryId,botId,requestKey:"previous-compat-one",body:"COMPAT_FIXTURE"});
  assert.equal((await request("remotePrimaryEnqueue",{primaryId,botId,requestKey:"previous-compat-one",body:"COMPAT_FIXTURE"})).id,one.id);
  await wait(async()=>{const v=await view();return JSON.stringify(v).includes("OLD_COMPAT_DONE")&&v;});
  assert.equal((await request("remotePrimaryResume",{primaryId,botId})).resumed,true);
  const long=await request("remotePrimaryEnqueue",{primaryId,botId,requestKey:"previous-compat-long",body:"LONG_FIXTURE"});
  await wait(async()=>{const v=await view();return v.queue.some(q=>q.id===long.id&&q.state==="running")});
  const queued=await request("remotePrimaryEnqueue",{primaryId,botId,requestKey:"previous-compat-withdraw",body:"NEVER_EXECUTE"});
  const withdrawn=await request("remotePrimaryWithdraw",{primaryId,botId,queueId:queued.id});
  assert.equal(withdrawn.state,"withdrawn");
  const stopped=await request("remotePrimaryStop",{primaryId,botId,queueId:long.id});
  assert(["cancelled","cancelling"].includes(stopped.state));
  const disabled=await request("remoteServerPreviousDisable",{authorized:true});assert.equal(disabled.state,"degraded");
  await assert.rejects(request("remotePrimaryCatalog"),/runtime|integrity|version/i);
  assert.equal(channel.stats.proofs>=2,true);
  console.log("PASS explicit old compatibility: actual exact 2.0.18 catalog/view/task/send/withdraw/stop/resume, no new peer owner operations, no automatic fallback, explicit disable");
})().catch(e=>{console.error(e.message);process.exitCode=1}).finally(()=>channel.closeAll());
NODE
node "$temp/old/cli.cjs" service status --ssh uwa-ci > "$temp/compat-after"
find "$temp/home/.uwa/remote-runtime" -type f -exec sha256sum '{}' ';' | sort > "$temp/compat-hashes-after"
cmp "$temp/hashes-before" "$temp/compat-hashes-after"
test ! -e "$temp/home/.uwa/remote-upgrade.json"
test ! -e "$temp/home/.uwa/remote-runtime.previous"
if [[ "${UWA_PREVIOUS_GUI:-0}" == 1 ]]; then
  node - "$temp" "$remote_node" "$repo" <<'NODE'
const fs=require("node:fs"),path=require("node:path"),{execFileSync}=require("child_process");
const [dir,nodeId,root]=process.argv.slice(2),primaryId=JSON.parse(fs.readFileSync(path.join(dir,"race-primary"))).result.id;
const binding={nodeId,root,repoRoot:root,branch:"main",base:execFileSync("git",["-C",root,"rev-parse","HEAD"],{encoding:"utf8"}).trim()};
fs.writeFileSync(path.join(dir,"previous-desktop.json"),JSON.stringify({root,binding,primaryId}));
NODE
  npm run build
  export UWA_PREVIOUS_FIXTURE="$temp/previous-desktop.json"
  if [[ "${UWA_HEADLESS:-0}" == 1 ]]; then
    node_modules/.bin/electron --no-sandbox --disable-gpu --headless --ozone-platform=headless --ozone-override-screen-size=1360,880 checks/previous-server-desktop.cjs
  else
    xvfb-run -a node_modules/.bin/electron --no-sandbox checks/previous-server-desktop.cjs
  fi
  find "$temp/home/.uwa/remote-runtime" -type f -exec sha256sum '{}' ';' | sort > "$temp/compat-gui-hashes-after"
  cmp "$temp/hashes-before" "$temp/compat-gui-hashes-after"
fi

#!/usr/bin/env bash
# Actual disposable OpenSSH: installed owner-local current CLI still acts
# as trusted explicit read-only client to exact public predecessor 2.0.18.
set -Eeuo pipefail
cd "$(dirname "$0")/.."
temp=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/uwa-compact-owner.XXXXXX")
chmod 700 "$temp"
pids=()
cleanup(){
  if [[ -f "$temp/ssh-config" && -f "$temp/old/cli.cjs" ]]; then
    UWA_SSH_CONFIG="$temp/ssh-config" UWA_STATE_DIR="$temp/client" node "$temp/old/cli.cjs" service stop --ssh old18 >/dev/null 2>&1 || true
    UWA_SSH_CONFIG="$temp/ssh-config" UWA_STATE_DIR="$temp/client" node cli.cjs service stop --ssh owner-current >/dev/null 2>&1 || true
  fi
  for pid in "${pids[@]}"; do kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; done
  rm -rf "$temp"
}
trap cleanup EXIT
mkdir -m 700 "$temp/old" "$temp/bin"
ln -s "$(command -v node)" "$temp/bin/node"
git archive b8b9f27ce16cf236fa45714e2c53822da18e785d | tar -x -C "$temp/old"
ssh-keygen -q -t ed25519 -N '' -f "$temp/client-key"
cp "$temp/client-key.pub" "$temp/authorized"; chmod 600 "$temp/authorized"
for alias in old18 owner-current; do
  mkdir -m 700 "$temp/$alias"
  ssh-keygen -q -t ed25519 -N '' -f "$temp/host-$alias"
  port=$(python3 -c 'import socket;s=socket.socket();s.bind(("127.0.0.1",0));print(s.getsockname()[1]);s.close()')
  cat > "$temp/force-$alias" <<EOF
#!/bin/sh
export HOME='$temp/$alias'
export PATH='$temp/bin':\$PATH
exec sh -c "\$SSH_ORIGINAL_COMMAND"
EOF
  chmod 700 "$temp/force-$alias"
  cat > "$temp/sshd-$alias" <<EOF
Port $port
ListenAddress 127.0.0.1
HostKey $temp/host-$alias
PidFile $temp/pid-$alias
AuthorizedKeysFile $temp/authorized
AllowUsers $(id -un)
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitEmptyPasswords no
UsePAM no
AllowTcpForwarding no
PermitTunnel no
X11Forwarding no
ForceCommand $temp/force-$alias
EOF
  /usr/sbin/sshd -D -e -f "$temp/sshd-$alias" > "$temp/$alias.log" 2>&1 &
  pids+=("$!")
  sleep 1
  if ! kill -0 "${pids[-1]}" 2>/dev/null; then cat "$temp/$alias.log"; exit 1; fi
  printf '[127.0.0.1]:%s %s\n' "$port" "$(cat "$temp/host-$alias.pub")" >> "$temp/known-hosts"
  cat >> "$temp/ssh-config" <<EOF
Host $alias
  HostName 127.0.0.1
  User $(id -un)
  Port $port
  IdentityFile $temp/client-key
  IdentitiesOnly yes
  UserKnownHostsFile $temp/known-hosts
  GlobalKnownHostsFile /dev/null
EOF
done
export UWA_SSH_CONFIG="$temp/ssh-config" UWA_STATE_DIR="$temp/client"
node "$temp/old/cli.cjs" service start --ssh old18 > "$temp/old-status"
node cli.cjs service start --ssh owner-current > "$temp/current-status"
HOME="$temp/old18" UWA_STATE_DIR="$temp/old18/.uwa/service" node "$temp/old/cli.cjs" server key > "$temp/old-key"
# Independent owner-local source of public key and exact node; no auto trust.
HOME="$temp/owner-current" UWA_STATE_DIR="$temp/owner-current/.uwa/service" node - "$temp" <<'NODE'
const a=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),crypto=require("node:crypto"),{DatabaseSync}=require("node:sqlite");
const temp=process.argv[2],runtime=path.join(temp,"owner-current/.uwa/remote-runtime"),discovery=JSON.parse(fs.readFileSync(path.join(temp,"old-key"),"utf8"));
const db=new DatabaseSync(path.join(temp,"old18/.uwa/service/state.sqlite"),{readOnly:true});let p;try{p=db.prepare("SELECT nodeId,publicKey FROM server_identity WHERE id=1").get();}finally{db.close();}
const fingerprint=crypto.createHash("sha256").update(crypto.createPublicKey(p.publicKey).export({type:"spki",format:"der"})).digest("hex");
a.deepEqual([discovery.nodeId,discovery.publicKey,discovery.fingerprint],[p.nodeId,p.publicKey,fingerprint]);
require(path.join(runtime,"service.cjs")).service("server.pin",{...p,fingerprint,target:"old18"});
const current=JSON.parse(fs.readFileSync(path.join(temp,"current-status"),"utf8"));
a.equal(require(path.join(runtime,"remote-daemon.cjs")).runtimeFingerprint(),current.runtime);
NODE
node_id=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["nodeId"])' "$temp/old-key")
HOME="$temp/owner-current" UWA_STATE_DIR="$temp/owner-current/.uwa/service" node "$temp/owner-current/.uwa/remote-runtime/cli.cjs" server previous-status --ssh old18 --node "$node_id" > "$temp/result"
node "$temp/old/cli.cjs" service status --ssh old18 > "$temp/old-after"
node - "$temp" <<'NODE'
const a=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),t=process.argv[2],read=n=>JSON.parse(fs.readFileSync(path.join(t,n),"utf8"));
const result=read("result"),old=read("old-status"),after=read("old-after");a.equal(result.state,"verified-predecessor");a.equal(result.runtime,"2c8358a2e96be21c676d6f10071f10ad4f65b4f21f537a9254d86395008860b2");a.equal(result.version,"2.0.18");a.equal(result.nodeId,read("old-key").nodeId);a(!result.upgradeSupported&&!result.quiescenceVerified);a.equal(old.pid,after.pid);a.equal(old.runtime,after.runtime);
console.log("PASS actual installed owner-local current CLI explicit previous-status over real OpenSSH to exact public 2.0.18, no fallback or old mutation");
NODE

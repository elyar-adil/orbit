#!/usr/bin/env bash
# Disposable actual loopback OpenSSH proof, unchanged legacy and concurrent fresh root.
# Never a user server, no provider, worker, queue, PTY work or activation.
set -Eeuo pipefail
cd "$(dirname "$0")/.."
temp=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/uwa-managed-proof.XXXXXX")
chmod 700 "$temp"
pids=()
mkdir -m 700 "$temp/bin"
ln -s "$(command -v node)" "$temp/bin/node"
cleanup(){
  for pid in "${pids[@]}"; do kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; done
  rm -rf "$temp"
}
trap cleanup EXIT
ssh-keygen -q -t ed25519 -N '' -f "$temp/client"
cp "$temp/client.pub" "$temp/authorized"; chmod 600 "$temp/authorized"
for name in proof legacy race attest; do
  mkdir -m 700 "$temp/$name"
  ssh-keygen -q -t ed25519 -N '' -f "$temp/host-$name"
  port=$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1]); s.close()')
  cat > "$temp/force-$name" <<EOF
#!/bin/sh
export HOME='$temp/$name'
export PATH='$temp/bin':\$PATH
exec sh -c "\$SSH_ORIGINAL_COMMAND"
EOF
  chmod 700 "$temp/force-$name"
  cat > "$temp/sshd-$name.conf" <<EOF
Port $port
ListenAddress 127.0.0.1
HostKey $temp/host-$name
PidFile $temp/pid-$name
AuthorizedKeysFile $temp/authorized
AllowUsers $(id -un)
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitEmptyPasswords no
UsePAM no
AllowTcpForwarding no
PermitTunnel no
X11Forwarding no
ForceCommand $temp/force-$name
EOF
  /usr/sbin/sshd -D -e -f "$temp/sshd-$name.conf" > "$temp/$name.log" 2>&1 &
  pids+=("$!")
  sleep 1
  if ! kill -0 "${pids[-1]}" 2>/dev/null; then cat "$temp/$name.log"; exit 1; fi
  printf '[127.0.0.1]:%s %s\n' "$port" "$(cat "$temp/host-$name.pub")" >> "$temp/known-hosts"
  cat >> "$temp/ssh-config" <<EOF
Host $name
    HostName 127.0.0.1
    User $(id -un)
    Port $port
    IdentityFile $temp/client
    IdentitiesOnly yes
    UserKnownHostsFile $temp/known-hosts
    GlobalKnownHostsFile /dev/null
EOF
done
UWA_MANAGED_PROOF_REAL_SSH="$temp" UWA_MANAGED_SPLIT_REAL_SSH="$temp" UWA_MANAGED_ATTEST_REAL_SSH="$temp" UWA_MANAGED_ATTEST_REAL_SSH_BIN="$(command -v ssh)" UWA_SSH_CONFIG="$temp/ssh-config" node --test checks/managed-proof-local.test.cjs checks/managed-split-boundary.test.cjs checks/managed-attest-local.test.cjs

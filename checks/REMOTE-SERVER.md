# Remote Server architecture (ORB-085 / 086 / 087 / 088)

## What exists today

The explicitly authorized SSH owner bootstrap already installs a private, manifest-checked Uwa runtime under the remote user's home, starts a real detached Node daemon on an authenticated loopback-only socket, and stores Bot identity/primary/task queues, events, messages and credentials in its own private SQLite service. The daemon and accepted tasks continue independently of the desktop, including after SSH requests disconnect. Current administration, however, starts a new SSH process, Python bootstrap and one-shot CLI process for each RPC. Version mismatch safely refuses reuse but does not yet have a transactional upgrade/rollback workflow. This is not the intended final server UX.

## Mandatory server target

- Explicit owner-authorized first install and independently verified server key fingerprint (no guessed trust or unsolicited install), version/capability negotiation, authenticated persistent multiplexed channel per actual node and user. No sensitive request before the proof on that same channel.
- Remote owns Bots and unique primary/task contexts, execution and queue state, durable peer route and receipts, provider sessions, workspace Git identity and private data. Desktop is a reconnectable client, not the executor. No public listener or direct remote shell grant to Bot credentials.
- Bounded typed RPC, cursor/replay, fair multiplexing, loss recovery, explicit unknown mutation reconciliation by durable ID/key, no unsafe downgrade from a configured pin. Reconnect preserves identity and history and does not start a second task.
- Explicit version install/update/rollback with integrity validation, no overwrite of active incompatible runtime, private per-user/workspace ownership, status/health/last heartbeat, bounded diagnostic logs, clear lifecycle, stop/upgrade checks and migration recovery. Remote runtime and client capability compatibility must be observable, not guessed.
- Future desktop setup: prompt user to verify an out-of-band fingerprint during an authorized server installation, show pin/capability/runtime/daemon status, keep existing remote workspaces separate, require explicit re-pairing after key changes. Mandatory server path for new remote projects once migration and setup are fully validated.

## First bounded milestone

Keep the existing resident daemon/bootstrap. Use one persistent SSH stdio channel into the installed version's server bridge, with signed random challenge using an independently pinned per-node Ed25519 server key, exact runtime fingerprint and negotiated typed capabilities. Validate node/key/version before sending any owner operation payload. Each RPC still checks owner identity and actual workspace/Bot/primary/Git scope. A configured channel does not fall back to legacy one-shot SSH after proof failure. Reads can explicitly reconnect; a lost mutation acknowledgement is unknown, never automatically replayed. Bound line length, concurrency, pending calls and connection lifetime. Remote detached daemon remains autonomous if the transport closes.

Acceptance: disposable two actual loopback OpenSSH nodes with independent private HOME and server keys, same path/Bot ID isolation, explicit fingerprint pin, wrong host/key/version/refusal before sensitive traffic, multiple typed requests over one SSH connection, exact receiving primary, real background task survives channel closure and reconnect returns actual receipts, unknown mutation exact key reconciliation, and benchmark same operations repeated SSH versus authenticated channel (connection count and observed wall time, not a competitor claim). No independent physical host installs or real provider accounts used. Compare competitor workflows only after real comparative evidence; better reliability/latency is the design target.

### Implemented first channel: explicit owner trust

The installed remote runtime includes a server identity and stdio channel bridge, not a second scheduler. The resident daemon remains the only executor. Owner explicitly installs/starts the matching remote runtime using the existing authenticated SSH bootstrap. In a separately trusted session on the intended remote, the owner runs the local server key command and verifies its node ID and key fingerprint. On the desktop/source:

```sh
uwa service start --ssh HOST
uwa server key --ssh HOST --node NODE_ID
uwa server trust --ssh HOST --node NODE_ID --fingerprint VERIFIED_SHA256
uwa server pins
uwa server status --ssh HOST --node NODE_ID
```

Do not copy a fingerprint from an unexpected/rebound SSH alias; confirm it independently from the intended remote owner. Pinning the same key is idempotent. A changed server identity/key is refused, not automatically trusted. Explicitly unpin only when the owner has decided to remove that trust, and then independently verify the intended new server:

```sh
uwa server unpin --ssh HOST --node PREVIOUS_NODE_ID
```

The persistent transport starts a single SSH stdio child and reads public matching-runtime manifest/nonce/X25519 client-public greeting. The remote installed bridge first checks the actual resident daemon's version and readiness, then creates an ephemeral X25519 key, signs both ephemeral public keys and both nonces, actual node identity, runtime and exact capability list with its retained owner-private Ed25519 key. The client verifies its explicitly pinned key and transcript before sending an application frame. HKDF-SHA256 derives independent directional AES-256-GCM keys; per-direction monotonic frame sequence and transcript-bound AAD prevent replay, reorder and modification. Even an SSH endpoint that relays a genuine signed proof cannot decrypt the resulting application frames without the real ephemeral key. The experiment verifies handshake/ciphertext boundaries, not independent adversarial OS compromise.

The typed allowlist comprises public server status/node resources/workspace inspection and the already scoped primary catalog/view/task-create/enqueue/withdraw/stop/resume owner operations. The same service repeats actual node/root/repo/HEAD/branch/Bot/primary/task identity and durable-key checks. Running daemon version and current installed runtime are checked before operations. Owner-only identity/pins cannot be accessed via a task credential. No arbitrary shell, provider/tool credential export or public listener is added.

Desktop primary/task operations use the persistent channel whenever the actual node/SSH alias has an owner-configured pin. A configured pin failure never downgrades to one-shot SSH. Existing unpinned projects still use the legacy compatibility path at this initial migration stage; the mandatory server default requires an explicit setup UX. A missing existing trust store is refused rather than treated as fresh. Connection, frame, pending-request, session and idle budgets are bounded. Read-only operations may reconnect once to the same pinned server; a lost mutation acknowledgement is unknown, not automatically replayed. The existing durable queue key is reconciled explicitly. Closing transport does not stop the remote daemon or accepted work.

An owner may exercise typed calls explicitly; a batch is read-only (1–32 operations), so partial mutation ambiguity is avoided:

```sh
uwa server call --ssh HOST --node NODE_ID --method server.status
uwa server batch --ssh HOST --node NODE_ID --requests-json '[{"method":"server.status","data":{}},{"method":"node.info","data":{}}]'
```

No automatic host installation, remote version overwrite or trust by guessed key is introduced. The matching runtime must be installed/started using the existing explicit SSH owner flow. Transparent first-time trust UI, server-specific update/rollback package lifecycle, richer capability negotiation/streamed event subscriptions and automatic reconnect UX beyond the bounded RPC path are future steps. This preview uses an owner OS-user security boundary, not protection against arbitrary malicious same-user programs.

## Actual first-milestone acceptance

Reproduce with npm test, npm run build, and bash checks/server-ssh-ci.sh on Linux with OpenSSH. The exact runtime passed 36/36 Node tests, Vite build, staged Tauri actual private-state IPC/backend/PTY smoke, and the targeted two real unprivileged loopback SSH listeners (exit 0), with fixture providers only.

- Explicit matching-runtime bootstrap installed once and reused the same daemon; authenticated descriptor listen was loopback-only. Actual owner independently acquired the remote key fingerprint, bad pin was refused, and the valid pin negotiated actual resident daemon runtime/capabilities on the same channel. No application frame appeared before proof.
- Actual existing desktop backend sent four sequential primary-catalog reads over four legacy SSH processes, then four equivalent reads via one authenticated persistent channel, followed by four concurrent typed reads over that same connection. Final exact-runtime sample under shared loopback load: **1,625 ms vs 661 ms** for the four sequential reads, and **4 vs 1 SSH connections**. This is one local fixture measurement, not a general network latency guarantee or a competitor benchmark. An independent actual owner CLI read-only batch reused a single authenticated channel.
- Captured actual transport greeting and frame counts: application frames were ciphertext-only. Genuine alternate trusted SSH endpoint with different node ID, deliberately cloned node ID but different key, and changed installed runtime all received only public greeting, no application frames and no fallback to one-shot RPC. Changed live runtime on an existing verified channel also refused new mutations. Independent unit proof tests reject challenge/runtime/capability/signing-key mismatches, ephemeral-key substitution, replay, ciphertext tamper and relay decryption.
- Real remote owner-queue mutation acknowledgement was dropped after the authenticated server returned it; the client returned uncertainty, then exact original key found the same actual task and no duplicate launch. Closing the client transport entirely did not stop the resident daemon: it independently completed the fixture task, and a fresh verified connection recovered its actual receipt. A dropped idempotent read response automatically reconnected once to the same pin. Actual source task-bound credential was denied owner key/pin operations.
- The separate targeted server gate is included in Main checks for future CI, but this candidate has not been pushed/packaged. The full heavyweight Electron/SSH matrix was not repeated on this new exact candidate while rENDER work was prioritized; its focused server test covers the actual primary backend path. No independent physical SSH host, real model account, real remote TTY allocation, native new-versus-old OS packaging or competitor comparison is claimed.

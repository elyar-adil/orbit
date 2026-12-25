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

### Bounded pre-submission channel rollover (follow-up, partial)

Both AEAD directions and the server request ledger retain the existing hard
4,096-frame/session limit. Previously an always-active channel kept being reused
until encode refused the next frame; closing it at that moment could unnecessarily
make outstanding replies uncertain, and a not-yet-submitted mutation failed.
The client now reserves its remaining frame capacity synchronously before any
encoding or write, retires an exhausted per-pin channel only after all submitted
responses have arrived, and obtains a fresh independently authenticated proof
of the same expected pin/version before sending a waiting operation. The pin
snapshot, existing 32 pending / 8 pooled channel bounds, 15s per-request timeout,
20s handshake timeout, and existing read-only reconnect policy are preserved.
The known pre-submission budget race permits one fresh acquisition; this is not
an automatic replay of a submitted operation. Explicit predecessor compatibility
uses the same rollover and keeps its exact existing method allowlist (no fallback).

If an old pending response times out or disconnects, the old submitted request
still reports uncertainty and new waiters return an explicitly not-submitted
error, without sending a new frame. Later independent reads can reconnect.
Nothing in the rotation changes the remote daemon, Git workspace, runtime
manifest verification, trusted key or durable request-key semantics.

The actual two-node disposable OpenSSH fixture uses a smaller **internal client**
budget (3 then 2) to exercise the identical reservation/drain code without
requiring thousands of remote RPCs. Two concurrent old reads use the final
frames and the encrypted last response is held; a new real remote independent
context creation emits no frame/greeting until that reply arrives, then obtains
a fresh same-pin proof and commits its exact key once. A second scenario withholds
an actual committed old mutation reply through the unchanged request timeout:
old remains uncertain, the concurrent new mutation is known not submitted and
its key is absent in the actual remote SQLite database. Existing lost-ack,
no-downgrade, wrong node/key/runtime and daemon-survival tests remain in the same
fixture. Exact published 2.0.18 explicit compatibility uses a bounded budget and
real old typed operations; it retains the unchanged predecessor runtime. Real
AES-GCM unit coverage independently consumes all 4,096 frames each direction
and rejects frame 4,097. The lower client test budget cannot raise the hard
protocol limit or expose new methods. Physical hosts, arbitrary runtime upgrade,
real provider accounts and full long-session load behavior are not claimed.

## Actual first-milestone acceptance

Reproduce with npm test, npm run build, and bash checks/server-ssh-ci.sh on Linux with OpenSSH. The exact runtime passed 36/36 Node tests, Vite build, staged Tauri actual private-state IPC/backend/PTY smoke, and the targeted two real unprivileged loopback SSH listeners (exit 0), with fixture providers only.

- Explicit matching-runtime bootstrap installed once and reused the same daemon; authenticated descriptor listen was loopback-only. Actual owner independently acquired the remote key fingerprint, bad pin was refused, and the valid pin negotiated actual resident daemon runtime/capabilities on the same channel. No application frame appeared before proof.
- Actual existing desktop backend sent four sequential primary-catalog reads over four legacy SSH processes, then four equivalent reads via one authenticated persistent channel, followed by four concurrent typed reads over that same connection. Final exact-runtime sample under shared loopback load: **1,625 ms vs 661 ms** for the four sequential reads, and **4 vs 1 SSH connections**. This is one local fixture measurement, not a general network latency guarantee or a competitor benchmark. An independent actual owner CLI read-only batch reused a single authenticated channel.
- Captured actual transport greeting and frame counts: application frames were ciphertext-only. Genuine alternate trusted SSH endpoint with different node ID, deliberately cloned node ID but different key, and changed installed runtime all received only public greeting, no application frames and no fallback to one-shot RPC. Changed live runtime on an existing verified channel also refused new mutations. Independent unit proof tests reject challenge/runtime/capability/signing-key mismatches, ephemeral-key substitution, replay, ciphertext tamper and relay decryption.
- Real remote owner-queue mutation acknowledgement was dropped after the authenticated server returned it; the client returned uncertainty, then exact original key found the same actual task and no duplicate launch. Closing the client transport entirely did not stop the resident daemon: it independently completed the fixture task, and a fresh verified connection recovered its actual receipt. A dropped idempotent read response automatically reconnected once to the same pin. Actual source task-bound credential was denied owner key/pin operations.
- The separate targeted server gate is included in Main checks for future CI, but this candidate has not been pushed/packaged. The full heavyweight Electron/SSH matrix was not repeated on this new exact candidate while rENDER work was prioritized; its focused server test covers the actual primary backend path. No independent physical SSH host, real model account, real remote TTY allocation, native new-versus-old OS packaging or competitor comparison is claimed.

## Second milestone: guided owner setup and reconnect

The desktop SSH workspace now shows a Uwa Server status card. On an unpaired endpoint, choose Install / Start once and explicitly authorize installation into the selected SSH user's private account. The SSH transport still requires the existing known-host key. Both the probe and start bootstrap check the observed persisted node ID (or that the explicitly selected account is genuinely unregistered) before writing. A changed endpoint is refused. First install initializes and confirms the durable node ID; the desktop reconnects and checks the returned ID against the actual newly observed workspace before opening verification. Existing matching runtime is reused, not overwritten. Installation of an incompatible runtime refuses, even when the owner has clicked Start.

The fingerprint field starts empty. From an independently trusted terminal on the intended remote, obtain the public node/key fingerprint with `node ~/.uwa/remote-runtime/cli.cjs server key`. The desktop refuses an incorrect fingerprint and verifies the resulting pin on the signed same-channel handshake. It displays verified online state, protocol/capabilities/runtime (hover for exact ID, fingerprint and hash), or a reason for offline, identity or version failure. No repeated confirmation is needed after setup: opening the workspace/reloading checks the pinned service automatically; actual read operations transparently reconnect via the same verified pin. The owner can explicitly refresh the health card. The daemon is not stopped when the desktop closes. A stopped or incompatible daemon is reported as unavailable, not insecurely auto-started or overwritten.

Pairing persists a local workspace requirement and durable endpoint pin history. Even after explicit unpin, historical renderer snapshots cannot fall back to legacy primary RPC; the card requests re-verification. A new alias for a previously paired workspace must establish its own pin rather than silently downgrading. Existing never-paired projects still retain the compatibility path for now. Changed key/identity is not accepted automatically; repair requires explicit owner unpin and independently verified new fingerprint. The local owner trust store remains the OS-user security boundary.

**Important migration boundary:** runtime manifests change across versions and ordinary RPC refuses incompatible installations. The next milestone below implements an explicitly authorized quiescent upgrade for the precise published v2.0.17-preview.18 predecessor. Other versions or already authenticated Server installations need their original compatible client/remote CLI until their own signed maintenance protocol is validated. Do not overwrite active runtime or delete the service database, histories, identity/key or queue.

### Third milestone: transactional version lifecycle

The precise supported old Linux runtime is the complete SHA-256 manifest from published v2.0.17-preview.18 (source de7bf43f9c495e152088981c70666d9b95421ede). On an unpaired observed node the desktop version probe reports matching, missing, recognized upgrade, interrupted maintenance, or incompatible files. It never silently updates. Choose Maintenance upgrade and explicitly confirm that other old clients are closed and all active, queued, blocked or unknown work has been reconciled. The previous release had no application Server key; this first migration relies on the explicitly authorized SSH owner's already verified SSH host key plus observed node UUID, checking the persisted node in the actual remote bootstrap before writes. Payload is a public runtime bundle. A previously pinned node or existing application server/peer identity is refused by this legacy maintenance path.

The old runtime must match every supported file hash. The bootstrap checks the private DB and quiescence, detects active old daemon work, stages complete verified runtime under private permissions, journals the expected old/new fingerprints, node UUID and old running state, and asks the old daemon to stop using its exact runtime-aware idle stop command. It never kills a daemon/tasks; missing both private descriptor and lock is required for confirmed stop. It checks quiescence again before atomic Linux renameat2 directory exchange and retains the prior verified runtime. A private journal blocks normal new RPC and gates the new daemon's scheduler and admission during actual startup/health checks (running runtime, idle status, SQLite quick_check, same persisted node). Only after successful verification is the journal removed, allowing work. Existing database stays in place; schema additions are compatible with the exact old runtime; no live-state backup replacement or deleting history. Explicit same-version retry resumes an interrupted journal; mismatched journal/files or unconfirmed daemon state refuses. If new health fails, rollback swaps the exact prior runtime back only after confirming no active/pending/unknown work and confirmed safe stop, restarts original running daemon and verifies its health. If recovery is uncertain, retain journal and both runtimes; no force kill or destructive guess.

When new health succeeds, the GUI reconnects to the verified same node and prompts for the independently obtained Server fingerprint. Pin and actual authenticated channel operations then follow the established setup flow. Rollback here is only failed-before-promotion recovery, not an arbitrary post-activation downgrade: old runtime cannot interpret new application keys/peer state. Future versions with already-pinned Server identities need their own authenticated version negotiation, signed maintenance capability, package/rollback policy, and restart/upgrade lifecycle. Mandatory defaults and wider migration remain gated; no real user host installs, older unknown version guessing, or hot-upgrade claim.

### Actual second-milestone acceptance

Exact runtime: 36/36 Node tests and Vite build passed; real `UWA_SERVER_GUI=1 UWA_HEADLESS=1 bash checks/server-ssh-ci.sh` passed with two private loopback OpenSSH homes and fixture providers. Actual Electron renderer/IPC exercised declined/authorized setup, independent incorrect and valid fingerprint, empty prompt, automatic renderer reload reconnect, second node same workspace/Bot ID isolation, alias rebound degraded status, removal of prior pin and forbidden legacy downgrade, and explicit verification recovery. Backend also checks initial guarded installation of an unregistered node, idempotent restart of matching runtime, wrong-node and unbound reinstall refusal, same-key unknown mutation reconciliation and autonomous daemon completion. Repeated sample four legacy SSH requests 1,957 ms / four connections vs authenticated 917 ms / one connection under shared load; not WAN or competitor performance. The real GUI fixture is included in Main checks. Physical remote hardware, actual model accounts and native macOS/Windows remain unverified in this milestone.


### Actual third-milestone acceptance

The targeted upgrade gate archives exact published source, deploys the old runtime via its own old CLI to two real disposable OpenSSH listeners, and creates authoritative old Bot/primary and real completed fixture-provider work. Reproduce with `git fetch --depth 1 origin de7bf43f9c495e152088981c70666d9b95421ede` and `UWA_SERVER_GUI=1 UWA_HEADLESS=1 bash checks/server-upgrade-ssh-ci.sh` (or use Xvfb by omitting UWA_HEADLESS). It passed exit 0. Wrong node, altered prior runtime, active+queued work, independently parked pending queue while daemon stopped, and a simulated durable unknown task all refused without force-stop/destructive changes. A fixture-only Node wrapper forced candidate startup failure and verified automatic safe rollback to exact old runtime and healthy old daemon. Then it interrupted the SSH bootstrap after atomic exchange and actual new daemon start but before promotion; private journal survived, actual IPC start refused admission and normal RPC refused. Actual Electron explicit confirmation resumed maintenance, required independently obtained fingerprint and authenticated actual Server channel. Older three completed turns displayed, exact old node/primary/task/queue/event/profile rows compared unchanged in SQLite, same old durable key returned original queue ID with no duplicate execution. The new CI step requires the actual prior-version and desktop upgrade fixture; no real user host, real model, physical remote or native Windows test is claimed.

## Fourth milestone: default explicit SSH Connect prepares Server

The SSH connection form now makes the compatible first install/start part of the explicit **连接** action. It discloses that the selected SSH user's private runtime will be prepared, and that a mismatching version will never be silently upgraded. The normal flow shows actual endpoint, current stage and elapsed seconds: strict SSH host/workspace verification, recognized installed version and trust check, matching install/start or reuse, same-node canonical Git reconnect, then independent Server fingerprint verification when needed. Already paired healthy endpoints reconnect without reinstall/start or a repeat fingerprint prompt. The initial auto setup blocks primary/task RPC's legacy fallback while user fingerprint enrollment is pending (including prior renderer snapshots and stale catalog callbacks). A secondary explicit legacy option remains only for never-paired old projects; it cannot bypass a configured/pending pin. Ordinary verified SSH filesystem/terminal paths are still distinct from Server primary/task transport.

Cancel stops waiting and prevents any subsequent stage, invalidates stale dialogs/callbacks and does not claim to cancel an already submitted remote install. That actual SSH operation may finish; the UI explains that, tracks the in-flight endpoint and refuses duplicate installation while it is unresolved. A subsequent explicit reconnect re-observes and reuses exact matching installed runtime. SSH errors are shown in the current form, including strict host-key failure; stage-specific bounded wait timers avoid indefinite blank UI. Existing incompatible/unverified/maintenance-required remote runtimes are never overwritten. The first explicit Connect is owner authorization only for compatible installation/start after known SSH host key and actual node checks; independent app Server fingerprint remains required before protected Bot RPC. Paired offline recovery and different-version upgrade retain their explicit safe maintenance policy.

Actual local acceptance: Vite, 40/40 Node tests (including numeric bounded stage orchestration/duplicate unresolved install), `UWA_AUTO_CONNECT_GUI=1 UWA_HEADLESS=1 bash checks/server-ssh-ci.sh` exited 0 with two actual OpenSSH listeners, one genuinely uninstalled and one matching existing runtime. Wrong known host key visibly failed and no install; cancel before submission left fresh account untouched; actual default Connect displayed elapsed progress and automatically sent one complete bundle, blocked double submit, re-observed same node, required empty independently verified fingerprint before primary reads; canceled fingerprint remained fail-closed, accepted fingerprint authorized actual encrypted channel. Pinned reconnect submitted zero starts, cancellation after a real matching startup request did not claim remote cancellation and no duplicate installation occurred, confirmed existing matching daemon reused same PID and no new bundle, distinct nodes remained separate. Existing manual async confirmation and explicit legacy compatibility fixture `UWA_SERVER_GUI=1 UWA_HEADLESS=1 bash checks/server-ssh-ci.sh` also passed. This is UI-only; actual runtime manifest remains identical to 2.0.18/2.0.19. Native/physical remote and real provider tests are not claimed for this new UI milestone.

## Exact authenticated predecessor proof (staged, no upgrade authorization)

The new remote peer capability changes the installed runtime manifest, so normal current-runtime negotiation **fails closed** on released 2.0.18. A separate owner-only read-only command `uwa server previous-status --ssh HOST --node NODE_ID` recognizes only the exact published `b8b9f27ce16cf236fa45714e2c53822da18e785d` runtime manifest (fingerprint `2c8358a2e96be21c676d6f10071f10ad4f65b4f21f537a9254d86395008860b2`) and its original exact capability transcript. It uses the already independently pinned key, signed same-SSH challenge and ephemeral authenticated channel, only encrypted `server.status`, closes the dedicated connection, and returns the actual running prior runtime + active count with **upgradeSupported:false** and **quiescenceVerified:false**. There is no normal request fallback, key reset, installer, daemon stop, maintenance journal, candidate file, or upgrade mutation in this path.

Actual targeted disposable SSH test `git fetch --depth 1 origin b8b9f27ce16cf236fa45714e2c53822da18e785d && RUNNER_TEMP="$HOME" bash checks/previous-server-ssh-ci.sh`: installs the actual old release runtime using its own CLI, independently pins the real fixture key, current normal channel fails closed, explicit previous-status proves old key/node/version/capabilities, wrong key and node fail before application data, old daemon PID/runtime/files unchanged and no maintenance staging. No independent real host was used.

Remaining safety requirement: do not expose authenticated upgrade mutation until maintenance-session authorization is cryptographically bound to exact old/new manifests and node **on the same SSH session**, and all old channels/competing owner admission paths can be reliably excluded. The old 2.0.18 channel directly calls the service after status checks; the old daemon journal blocks task admission but does not by itself exclude all previously authenticated channel mutations. Explicit offline/quiescent maintenance (no force stop, no active/queued/unknown work including peers, closed competing client sessions), durable journal, private staged runtime, original trusted key, validated DB/routes/queues, health before promotion, atomic exchange and safe rollback must be verified, including a competing old-channel race. Until then preserve the exact old client and installed runtime; do not offer or advertise upgrade support.

### Exact predecessor admission negative control

The same disposable predecessor test deliberately opens an authenticated
2.0.18 channel **before** creating a fixture-only maintenance marker. A new
old-version bootstrap then refuses, but the existing channel can still
admit an actual primary queue entry; the old daemon's marker gate keeps that
entry unstarted. The fixture withdraws the exact entry before removing the
marker. This is a negative control, not an upgrade, and demonstrates that
an authenticated `active:0` read and a journal marker do **not** establish
exclusive admission.

Neither a new-client process lock nor a snapshot of old process IDs proves
that the old bootstrap/channel/CLI cannot race admission: old operations do
not acquire the new lock, and a previously authenticated channel can write
directly to SQLite after its status check. Atomic runtime exchange and the
later runtime-hash checks also cannot undo an already admitted request.
Until every writer is excluded across the entire maintenance interval,
`previous-status` remains proof-only and does not mutate the old runtime or
offer upgrade. A future offline path must provide a demonstrated admission
fence (e.g. an explicitly owner-controlled exclusive OS account/session
boundary), bind approval to the authenticated old node and exact old/new
manifests, drain all active/queued/unknown work including peers, preserve the
existing identity/database and verify same-node rollback. No process scan,
fingerprint string, timeout or guessed quiescence substitutes for that gate.

### Staged explicit known 2.0.18 compatibility (not upgrading)

The exact published 2.0.18 runtime can retain its existing primary functionality
without replacing the runtime or changing the old data schema. The current
desktop offers an explicit compatibility choice only when a previously
verified Server has a failed current-runtime connection. The owner confirms
the exact workspace. Every predecessor connection checks the frozen full
2.0.18 manifest, capability list, node and independently pinned Ed25519 key
before encrypted typed payloads. No automatic downgrade or legacy transport
for previously paired nodes. The mode is process-local and scoped to the
exact endpoint, pin and canonical workspace Git binding; a different Git
revision does not inherit it. The owner can exit, even if the old node is
offline. The normal current channel and resident peer sender never use it.

Only health and the old existing primary catalog/view, independent task
creation, durable enqueue, withdraw, stop and resume operations are exposed
on this bridge. New cross-node owner routes and encrypted peer delivery are
unavailable against this old version. No installation or upgrade option is
authorized by choosing compatibility; the old journal race still prevents
safe online upgrade. Existing old tasks and queues remain on the old node,
not exported or migrated. Keep the real physical host untouched pending
owner-directed maintenance design.

The exact old disposable SSH backend regression performs all seven old
primary operations, confirms actual synthetic provider completion, same-key
task/enqueue outcomes, cancellation/withdrawal, rejects unapproved mode and
new owner routes, rejects changed workspace revision, and exits explicitly.
The frozen old runtime hashes remain unchanged; no upgrade marker or prior
runtime directory is created. Reproduce with
`RUNNER_TEMP="$PWD" bash checks/previous-server-ssh-ci.sh`.

The actual current Electron GUI also passed, including rejected user consent,
explicit mode selection, real old primary conversation and new queued
message, explicit continuation of an old pause after task cancellation,
actual deterministic provider reply, new peer route refusal, and explicit
exit. Reproduce the combined old SSH and desktop regression with
`UWA_PREVIOUS_GUI=1 UWA_HEADLESS=1 RUNNER_TEMP="$PWD" bash checks/previous-server-ssh-ci.sh`.
This is Linux Electron/SSH evidence and native sidecar smoke, not macOS/Tauri
desktop package or physical host verification. CI runs both scoped peer and
old compatibility acceptance before any separately requested packaging.

### Staged current-runtime durable application admission seal

This is **not** an upgrade command or OS-exclusive quiescence proof. A Server
which already runs this exact new runtime can be sealed by its OS-account
owner's local terminal only:

```sh
uwa maintenance status
uwa maintenance seal --node <exact-node-id> --runtime <exact-sha256> --key <unique-durable-key>
uwa maintenance release <exact-epoch-id> --node <same-node-id> --runtime <same-sha256>
```

The owner must first resolve pending, running, cancelling, blocked, manual,
unconfirmed and unknown work. Seal only observes, never force-cancels,
deletes or alters tasks. It rejects when any durable task, primary queue,
message, worker job, delegation, waiter, credential, unresolved peer outbox /
inbound record or missing final task event remains. A new admission commits
either before seal (visible to blocker checks) or after it (denied). The
SQLite write transaction also gates schema initialization: a sealed existing
schema executes no DDL. The durable seal epoch has no automatic expiry;
a stale request key or old release cannot affect a newer epoch. The owner
may release only the exact epoch at the exact runtime/node, never by a
timeout or PID snapshot. The current-runtime verified owner channel also exposes typed status, explicit
seal and exact epoch release; no runtime replacement is exposed. The desktop
requires owner confirmation for this node-wide operation.

Every shared service transaction and internal tracked execution path meets
the same SQLite `BEGIN IMMEDIATE` gate. While sealed non-maintenance
transactions set SQLite `query_only`; no new profile, queue, primary, task,
worker, delegation, route, key or message write can commit. Existing exact
durable replays that require no write, signed completed receipts and reads
are available. A refused write on the authenticated channel is reported
uncertain (keep the exact key for reconciliation), rather than implying
that a preceding same-key submission was definitely never accepted.
Daemon background consumers cannot reserve or dispatch fresh work while
the gate is sealed. The epoch does not authorize a runtime exchange.

Reproduce:
```sh
UWA_MAINTENANCE_FENCE=1 UWA_SCOPED_PEER_GUI=1 UWA_HEADLESS=1 \
  RUNNER_TEMP="$PWD" bash checks/scoped-peer-ssh-ci.sh
```
This uses two actual OpenSSH listener accounts and two independent desktop
clients authenticated before the seal. It also tests a real task blocking
seal, explicit cancellation/final event before sealing, accepted IPC answer
discarded and recovered by exact key on the second channel, direct owner CLI
and concurrent typed mutations denied, no sealed SQLite bytes changed, epoch preserved through an explicit same-runtime daemon restart,
exact epoch releases and stale-key tombstones, independent encrypted peer
delivery refused at a sealed receiver then same-packet completion after
release, completed receipt and exact route replays retained while sealed.
A full runtime exchange still requires an independently justified same-session
authorization, exclusion of all unsupported old executables, complete OS
process/channel and filesystem quiescence, safe atomic staging and health/
rollback. The published exact 2.0.18 runtime cannot be retrofitted by this
new application gate; its explicit compatibility mode remains available.


### Current-runtime owner maintenance UI

The verified current-runtime remote Server card exposes “维护准入”. It shows
node, exact runtime, pinned fingerprint, current admission state, last/current
epoch, and the actual named blocker counts; it explicitly describes scope as
the **entire node**, rather than the selected Git project. New seal requires
confirmation against the observed last epoch, and the same authenticated
pinned current channel rechecks identity and generation inside the SQLite
transaction. A concurrent intervening seal/release is rejected rather than
using a stale confirmation. Release is for the exact named epoch only.
Both actions preserve durable intent locally before IPC, so a lost response,
closing/reopening the panel or reconnecting cannot generate a new epoch or
release another epoch by accident; same-key/tombstone lookup remains possible.
If the durable node-scoped record cannot be derived, read or saved, status
reads remain available but both mutation actions fail closed. A delayed
reply only clears the exact matching live persisted intent; a closed
dialog cannot clear another newer operation.

A confirmed sealed node is marked in the Server card. New primary sends
and independent task creation are disabled; typing/saving drafts, reading
history, and reconciling previously submitted exact requests remain available.
The old exact 2.0.18 compatibility path exposes no maintenance controls and
rejects the new typed owner operations. None of these actions stop tasks,
perform runtime exchange, install, package or upgrade a Server.

Actual Electron test on two disposable OpenSSH nodes passed: busy task
blocker count and disabled seal, stale generation rejection after a separate
owner epoch, declined confirmations, lost real seal and release IPC replies
recovered using the same intent after reopening, verified reconnect, other
node unaffected, sealed draft retention, and explicit exact release. The
original scoped cross-node Electron fixture then runs unchanged.
Reproduce with
`UWA_MAINTENANCE_FENCE=1 UWA_MAINTENANCE_GUI=1 UWA_SCOPED_PEER_GUI=1 UWA_HEADLESS=1 RUNNER_TEMP="$PWD" bash checks/scoped-peer-ssh-ci.sh`.

### Staged inactive candidate byte validation (no upgrade)

The matching new Linux runtime exposes typed `maintenance.candidateStage` and
`maintenance.candidateStatus` on the authenticated persistent Server
channel. The signed current hello includes the fingerprint of the actual
Server key signing that session; the desktop checks it against its
independent pin. Candidate operations require this same channel identity,
the exact active sealed epoch, node and current runtime, and recheck
application blockers in the same SQLite write transaction. The 2.0.18
predecessor bridge does not expose these operations.

The current owner CLI accepts an explicitly selected local JSON file:

```sh
uwa server candidate-status --ssh HOST --node NODE --epoch EPOCH
uwa server candidate-stage --ssh HOST --node NODE --epoch EPOCH \
  --key DURABLE_INTENT --candidate-file /path/to/bundle.json
```

The bundle has exactly four fields: `sourceRevision` (declared 40/64-digit
Git hash, **not independently verified Git provenance**), `candidateRuntime`
(SHA-256 of the sorted manifest), `manifest` (complete fixed runtime basename
inventory, SHA-256 per file), and `files` (those exact UTF-8 source strings).
The candidate runtime must differ from the running one. It is an integrity
check only, not a signature, trust, syntax, behavior or compatibility review.
The existing 400 KiB encrypted frame limit and 350 KiB total candidate-byte
limit are intentional; larger or changed-inventory bundles fail closed.

The Server reserves one private inactive directory under
`~/.uwa/maintenance-candidates` per exact epoch via exclusive mkdir (no
rename-overwrite), writes fixed no-follow exclusively created 0600 files,
checks complete inventory, size and byte SHA-256, fsyncs the private
directory, then records a separate immutable exact-intent receipt. Neither
half alone indicates success. Exact same key/manifest/bytes replay verifies
both halves and returns the same receipt; new keys, changed bytes, wrong
scope, symlinks, partial/missing/corrupted intent, or tampered staged bytes
cannot replace the candidate. A caught failure before commitment cleans only
its own private partial directory, never an unknown or committed candidate.
Interrupted/uncertain bytes are retained for explicit inspection. At most
eight retained epochs; no automatic deletion. Released epochs cannot be
used to validate a candidate. No command executes candidate code, exchanges
or replaces runtime directories, stops a daemon, migrates SQLite, alters
the active Server identity, or claims OS quiescence/upgrade support.

Actual two disposable SSH nodes validated wrong node/key/epoch/manifest/size
and failed late-file cleanup; an independently authenticated second desktop
lost an accepted IPC reply, a separate pinned CLI recovered the same
immutable candidate by exact key, and altered bytes/missing or corrupt
receipt, file/root symlink and other node misuse were refused. Active runtime
manifest, resident daemon PIDs, Server keys and the sealed SQLite byte digest
were unchanged. Explicit epoch release makes candidate validation stale, not
an upgrade. Reproduce:
```sh
UWA_MAINTENANCE_FENCE=1 UWA_CANDIDATE_STAGE=1 RUNNER_TEMP="$PWD" bash checks/scoped-peer-ssh-ci.sh
```
A future supported exchange still requires externally trusted source/build
provenance, fully authenticated finalization authorization, exclusion of
unsupported old processes, OS session/filesystem quiescence, atomic swap
and health/rollback. None is implemented by this candidate receipt.


## 当前 pinned 主会话的有界自动只读恢复

此前一次 `remotePrimaryView` 失败会清除 `verified`，而定时轮询仅在
`verified` 时运行，故一次间歇性 SSH 故障可能在网络恢复后仍永久停留
在禁用状态、Server 面板仍报在线。现在仅已成功读取的、当前运行版本且
拥有同一独立 pin 的活动会话在本地 transport 断线诊断后自动恢复：
原已提交操作不重放；读取历史与目录时禁用发送、停止、撤回和新请求
核对。等待 2.5s / 5s / 10s 三次有界退避（受活动 pane 轮询节奏和真实
SSH 超时影响）；完成或明确身份/版本/Git 错误、预算耗尽后不再自动
尝试。隐藏和关闭 pane 不启动新的后台恢复调用。草稿和失去确认的
原请求 key 保持原样，不以缺少回执证明失败或未执行。

恢复顺序是原 Server status（完整独立握手与现有运行时证明）、实际
目录（同一 Bot、唯一主会话/独立 task ID）、同一会话 view。只在三个
读取均成功且当前 pane、节点、规范 root/repoRoot/HEAD/branch、模式
与 pin 未变化后恢复已验证状态。已有当前 pinned view 轮询同样走
守卫；慢返回在 generation 或 Server 状态变化后不被接纳。维护准入
封锁依旧禁止新提交，读操作不解除封锁。

本地 owner IPC `expectedServer` 只允许 `remoteServerStatus`、
`remotePrimaryCatalog`、`remotePrimaryView` 三项现有只读请求。
backend 在实际传输选择之前核对 owner SQLite 当前 pin 的 nodeId、
fingerprint、created、当前运行时以及未选中旧兼容模式，并用捕获的
pin 完成已有认证；接受数据前重复核对，不用先检查后重新取任意新 pin
的 UI-only 方案。真实 scope 错误不分类为 transient。不存在新的
远端 RPC、重试消息操作、自动安装、认证降级或运行态更新权限。

由于 `backend.cjs` 属于匹配 runtime manifest，这一 **未发布源码**
更改会改变运行时 hash；已发布 2.0.18 的固定 manifest/明确旧兼容能力
不变。精确前一未发布源码 `17a5ff872d0712bb0c2a4a1b4cffc86d627e08fb`
运行真实旧 daemon 的测试可用
`UWA_RECOVERY_EXACT_PREVIOUS=1 bash checks/previous-server-ssh-ci.sh`
（需该 Git commit 对象已在本地）独立运行；新客户端必须拒绝旧版本，
不启动旧兼容 fallback 或原地升级。此前运行时和旧 daemon 保留不变。

自动验收：
- `UWA_SERVER_GUI=1 bash checks/server-ssh-ci.sh` 实际 Linux Electron、
  两个独立 OpenSSH fixture。丢失一条实际提交的加密 admission ACK，
  用真实 SSH 连接到已关闭的 TCP 端口，断线期间远端 provider fixture
  自主完成。网络恢复后无需刷新按钮，重新显示同一原 taskId/receipt；
  原请求 key 和草稿不会自动清除或重放，SQLite 唯一记录及 provider
  仅一次 start/done；错节点、真实 Git branch 错误停止轮询，有限
  离线退避结束后显示手动刷新，等待恢复时解除 pin 并进入明确修复亦不覆盖修复状态；均无 application frame 或 legacy fallback。
  另验证旧 pin 指纹、创建时间、runtime 和真实解除后重新验证的 pin
  在传输前拒绝，受守卫的变更请求同样拒绝。
- `UWA_PREVIOUS_GUI=1 bash checks/previous-server-ssh-ci.sh`
  实际已发布 2.0.18 明确手动兼容选择，当前自动恢复 guard 不使用
  该兼容路径；未确认执行、旧版本维护限制保持不变。
- 不代表跨实体物理节点、用户真实模型、macOS/Windows 或任意外部
  副作用验收，不改变现有打包和发布状态。


## Passive startup restoration, without blocking project selection

Earlier `boot()` awaited the most recent saved remote project through passive
`connect(project)`. That path had no staged progress or cancel control and
could wait the existing 35s remote info timeout with the recent project landing
hidden. If another user selection advanced the connect generation, the older
boot call still unconditionally re-opened the welcome page when its own call
returned no project, potentially hiding the newer workspace.

The saved SSH boot restoration now presents the usable recent/local project
landing before the remote read, and uses the same global elapsed progress card
and cancel control with a distinct "恢复 SSH" read-only phase. It never calls
automatic install/start or explicit maintenance upgrade/fingerprint trust:
the automatic preparation path remains limited to a user-initiated Connect.
A changed saved Git baseline leaves the project unbound to the new revision; select it explicitly for the existing rebind confirmation. The usual subsequent read-only Server status shows actual ready/setup/repair or
offline state; pending independent fingerprint verification continues to deny
legacy remote Bot primary operations. Cancel stops the UI's wait (not a claim
that SSH was killed). Superseding a passive restoration closes its progress
card quietly; an older result/exception cannot restore the landing or overwrite
the newly selected workspace. The generation is checked after local service
initialization too, so boot does not initiate an old selection over a newer
user action. This is an independent UI-only change: no backend, channel,
manifest, trust schema, remote runtime, or package version changes.

Acceptance: `UWA_AUTO_CONNECT_GUI=1 bash checks/server-ssh-ci.sh` uses actual
Linux Electron and two disposable OpenSSH owners. Startup delay is injected
only in the test's SSH transport wrapper, which forwards the real info request
and records its actual completion. Saved unverified workspace reload does not
install/start/trust or prompt automatically; the explicit independent
verification remains necessary. The verified saved workspace is restored
with elapsed progress and visible recent/local controls; cancel before real
delayed response keeps saved workspace state and pin/PID unchanged. A user
selects a separate genuinely saved local workspace during another pending
startup restore; the real old SSH response finishes and the local workspace
stays visible, without stale welcome/failure card/cancellation toast or any
remote start. A real changed Git branch also leaves the saved binding intact with explicit rebind guidance and no startup modal. Explicit selection of the same saved host supersedes passive restoration without a stale response or an additional install. Explicit reopening uses the original verified Server (same
daemon PID, no bundle/start). Existing fresh automatic Connect, cancellation
before/after installation, strict SSH host key, no duplicate submission and
matching runtime reuse also exercised. No physical hosts, real user data,
native macOS/Windows, automatic upgrade or release are implied.


## Desktop read-only inactive candidate readiness (no upgrade)

The owner maintenance dialog previously showed application blocker counts and
admission sealed/open, but did not expose the already-existing inactive
candidate inspection at all. In particular, zero application blockers and an
admission seal are **not** proof that OS sessions/filesystem are quiescent.
The dialog now states these three distinct facts: application admission
sealed/open, OS quiescence unverified, and upgrade unsupported.

Only opening the dialog or explicitly pressing **核对状态** reads candidate
metadata; the existing seal/release actions still operate on their original
durable intents, without automatically inspecting, staging or promoting
a candidate. The new local desktop adapter
`remoteMaintenanceCandidateStatus` uses the already-existing typed
`maintenance.candidateStatus` read. It requires the independently verified
current pin (node, fingerprint **and creation identity**), exact runtime and
live sealed epoch. The Server itself checks the same authenticated session
and zero application blockers. After the candidate response the adapter
checks the same pin again, validates exact scope, metadata and manifest
digest, and reads authoritative `maintenance.status` again to confirm the
same live sealed epoch and all known application blocker counts zero before
returning a small summary. Neither read authorizes runtime exchange. It
does not return the durable candidate intent key, full manifest or source
bytes to the desktop.

The UI distinguishes no committed candidate for this epoch, verified
inactive bytes (not executed; source provenance and behavior unverified),
and incomplete/tampered/uncertain candidate retained for explicit inspection.
Exact identifiers and declared source revision are in a collapsed detail
disclosure. If the epoch changes or the selected node/pin/runtime changes
during inspection, the old result is not presented; the owner must refresh.
The existing admission controls remain separate. No stage/upload/delete,
candidate execution, installation, release or upgrade action is added; no
automatic release. A byte checksum never establishes trusted source, runtime
compatibility, OS quiescence or safe upgrade.

Only the local backend adapter and desktop presentation change; there is
no new remote-side RPC or mechanism. Because `backend.cjs` is included in
the current **unreleased** runtime manifest, its fingerprint changes. The
exact released 2.0.18 primary compatibility capability set remains fixed
and cannot access candidate maintenance. Current source refuses mismatched
immediate previous runtime without payload or modification:
`UWA_RECOVERY_EXACT_PREVIOUS=1 UWA_RECOVERY_PREVIOUS_REVISION=2a2ecb454992cac51b5dcaba0f1ced9b2aa8112f bash checks/previous-server-ssh-ci.sh`
(the exact commit object must already be available locally).

Acceptance: `UWA_MAINTENANCE_GUI=1 UWA_SCOPED_PEER_GUI=1 bash checks/scoped-peer-ssh-ci.sh`
uses two real disposable SSH owner HOMEs and Linux Electron. Existing
maintenance blocker/unknown intent/reconciliation regression is exercised.
The fixture explicitly stages inactive bytes via the existing authorized
CLI (not the GUI), validates absent/byte-validated inactive status, tampers
a disposable inactive file and withholds its intent marker (no cleanup or
overwrite; unconfirmed shown), then restores its own fixture bytes.
Wrong exact pin/node/epoch is refused; active runtime file hashes, resident
daemon PID, Server key and sealed SQLite digest remain identical, and an
inactive fixture execution sentinel stays absent. An actual epoch release
between the candidate reply and post-read maintenance status makes the
adapter refuse the stale result and reflect current admission status. Old
released epoch cannot be inspected; inactive bytes remain retained. No real
user host, paid model, cross-platform native packaging, OS quiescence or
upgrade support is claimed.

## Version-neutral authenticated upgrade observation (source candidate)

This is a read-only step toward automatic safe upgrades on **explicit Connect**,
not an upgrade mechanism. An already pinned Server with a version mismatch is
inspected in two stages:

1. The client-supplied SSH bootstrap computes a bounded digest of the fixed,
   owner-private installed runtime inventory. It checks the expected persisted
   node and does not initialize a directory, launch the installed runtime,
   upload code, modify files, or change the daemon. The observation alone is
   not trusted and is not health evidence.
2. Only an exact locally catalogued published runtime may be selected for a
   separate signed challenge. The catalogue currently reconstructs 2.0.18
   (`b8b9f27ce16cf236fa45714e2c53822da18e785d`), 2.0.19
   (`f63730d58b477d97e971bc958d40fba061210755`), 2.0.20
   (`f1cd9cf34c26e5388ae241cf0ac2bbdd2ab1aa02`) and published
   2.0.21 Preview 22 (`3cc670415e28fec4700f5dc6589136df45fe9603`) manifests; the exact
   Server capability transcript, independent pinned Ed25519 key and node,
   ephemeral keys and nonces must agree before the first encrypted status
   frame. Unknown or altered bytes, changed key or node do not fall back to
   an application transport. The owner pin is reread before accepting results.

The dedicated channel exposes only `server.status`, the exact known
`maintenance.status`, and `maintenance.candidateStatus` when an already
explicitly sealed live epoch has zero application blockers. A candidate
response is scope/manifest-digest checked and followed by another exact sealed
epoch/zero-blocker status read; a changed or unconfirmed epoch must not be
presented as a verified stage. No candidate bytes, full manifest, key or
intent record are returned to the GUI. A valid inactive candidate is neither
executed nor trusted source. Known active tasks, pending or unknown application
records are shown as blockers; an old runtime without the maintenance fence
is shown as such. Explicit Connect displays the read-only inspection and
deferred reason, while passive restoration and ordinary current-version
handshakes remain unchanged. Currently `upgradeSupported:false` and
`quiescenceVerified:false` are mandatory.

Acceptance: fetch the above exact Git objects, then run
`bash checks/upgrade-discovery-ssh-ci.sh` in an isolated Linux fixture account.
The test creates four disposable loopback SSH owners and synthetic OpenCode
adapters, verifies old runtime digest and key proof, normal current-path
refusal, wrong key/node before payload, unknown inventory/tamper, actual running
and expired task blockers, and the existing explicit owner application seal
against a pre-authenticated channel. On the sealed 2.0.20 and 2.0.21 fixtures, an explicitly
staged inactive candidate is reported, altered fixture bytes are unconfirmed,
and an execution sentinel remains absent. The automatic inspection performs
no seal, staging, release, install or switch. Existing authoritative status
reads may observe expiry of an already stale task lease. The fixture checks
sealed SQLite bytes remain identical during inactive-candidate inspection.
The explicit 2.0.18 compatibility action is not displayed when a different
known older release was authenticated; unknown releases remain blocked. Existing manual fixture owner
operations are only used to establish test states.

### Remaining automatic upgrade acceptance gates (not implemented)

- A compatible capability-negotiated maintenance entry point and locally
  verified release revision/manifest metadata in the packaged client; never
  infer authority from a remote-declared version or candidate digest.
- An account-owned admission gate that participates in all daemon,
  pre-authenticated SSH channel, independent SSH RPC/PTY, remote worker,
  provider, and peer/outbox paths. Every admitted process/worker/transport
  must hold a lifetime lease across descendant execution. A provider's
  separately running shared Server must report actual session termination
  and tracked background work; a CLI wrapper's exit is insufficient.
  Legacy runtimes without the gate/leases cannot prove safe quiescence.
  A failed or lost response cannot be interpreted as a lease release.
- Stage a complete candidate side-by-side with independently verified
  release digest, durable intent and rollback metadata while preserving the
  old runtime and data. Explicit normal Connect can eventually initiate
  automatic safe maintenance; do not seal/strand an existing server solely
  because a candidate could be staged. Busy/unknown/queued/peer work,
  active or unverifiable external execution and unresolved receipts defer
  the switch. Never cancel or drop that work automatically.
- Transactionally seal new application admissions, drain already admitted
  channel requests and all tracked OS process/provider leases, acquire the
  exclusive gate, recheck node, key, runtime, exact DB scope and zero blockers;
  only then atomically switch complete directories/pointer and start the new
  daemon under the gate. Confirm same node/key, runtime, DB health and
  history before reopening admission. Old compatible clients must be fenced
  rather than circumventing the lease. Uncertain responses reconcile the
  exact durable epoch/intent; rollback requires verified exclusive idle
  state and intact previous bytes. No forced process kill or stale lock
  dismissal.
- Real tests on independent hosts and two owners, including existing
  authenticated channels, live PTY/provider/background tool and peer relay,
  lost acknowledgment, restart and staged journal failure, active/unknown
  work, stale or replaced pin, successful verified idle switch and recovery.
  Report unavailable or unsupported platform capabilities honestly. Passive
  restore stays read-only; explicit Connect automatically progresses only
  when the evidence-backed gates are satisfied.

The current application seal and inactive staging satisfy a small part of
these gates. They do not prove OS-wide exclusivity. In particular, automatic
sealing without a safe available switch would unnecessarily strand an existing
server, and is not done here.

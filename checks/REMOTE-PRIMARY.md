# ORB-080 / ORB-086 / ORB-103 — Verified remote primary protocol (CLI partial)

The SSH transport remains authenticated, manifest-checked and loopback-daemon only. The remote owner explicitly observes node identity and canonical workspace, uses a registered Bot ID on that node (not a local proxy) and obtains the remote service's unique primary session ID. Starting a remote primary requires `--node`, absolute `--root`, observed `--primary-id`, `--background`, and durable `--key`. The SSH bootstrap denies unpinned or malformed primary requests before owner commands; service transaction and daemon task admission independently enforce the expected node. The observed primary ID must still belong to the same canonical workspace and immutable Bot ID; it cannot silently create an alternative primary if an alias changes. Remote task get/events/stop accept an explicit node pin. Unknown transport outcome must be reconciled with the same durable key, not reexecuted with a new one.

The actual remote daemon uses its own SQLite primary registry, existing provider continuation, messages, FIFO, and task-bound credentials. Two Bots on the same authorized workspace on that remote node can exchange durable receipts; no cross-node or local proxy messaging is enabled. Legacy unscoped inbox messages stay manual. The remote CLI owner API is not available to a task-bound Bot.

## Reproduce

```sh
npm test
npm run build
UWA_PINNED_GUI=1 UWA_HEADLESS=1 bash checks/remote-ssh-ci.sh
```

The fixture uses two real unprivileged loopback OpenSSH listeners and separate disposable HOME/service directories. It registers the same Bot ID and same absolute root on the second node, checks independent primary IDs and empty foreign history; local fixture with same ID is independent too. Uses a deterministic fake OpenCode provider only, no real model or user data. Remote direct run must use the observed primary, wrong node/root/Bot is rejected, alias/restart reuse the same ID, busy user primary run precedes incoming peer FIFO; sender/receiver tasks, primary ID and actual receipt linked, same key reconnect does not run again. Existing SSH desktop file/Git guard and delegation/cancel tests remain unchanged.

## Verified read-only desktop catalog and transcript

A separate `SSH Bots` sidebar section is available only for an observed node and committed, pinned Git workspace. The owner explicitly reads the catalog; no local profile or proxy is renamed, copied or treated as a remote Bot. The remote registry is queried in its own Service transaction: node ID, canonical root, canonical Git worktree root, exact HEAD and branch must still match. Only existing scoped primary IDs and minimum identity fields (Bot ID/name/agent) are listed; no implicit primary creation. Selecting a main opens a dedicated scoped tab; a deliberate refresh retrieves up to the latest 20 direct user records and 20 Bot messages with real durable receipts and named provenance. Individual large text fields are visibly clipped to 4096 characters, not deleted; complete source history remains in the remote database. The initial catalog milestone had no writable composer or remote task action; the subsequent owner-send queue milestone below adds the scoped composer, not the independent task action. Errors remove the view's transcript and report that SSH primary is unavailable. Same-node alias uses the same main and tab; changed verified node/path cannot use another node's primary ID. Remote records are not persisted in local IndexedDB.

The actual two-loopback-OpenSSH fixture additionally tests owner RPC catalog/preview with same Bot ID/root in two remote DBs, wrong node/id and stale base rejection. Electron fixture `checks/remote-primary-desktop.cjs` runs under the same actual SSH script, selects remote cards, confirms sender/receipt display, alias/tab stability and different remote node isolation, observes real stale Git failure, and compares original local task record unchanged. No user data or provider account is accessed.

## Deliberately not part of this milestone

The legacy desktop SSH provider task pathway still uses local profiles; it is clearly separated from the authoritative remote catalog. The next milestone must validate exact Git branch/base/root within **actual remote daemon send admission**, persist FIFO/claims/drafts, reconcile disconnect, stop, unknown and restart without duplicate sends, and provide real task creation and fully interactive desktop primary chat. This existing CLI primary start explicitly binds node+canonical path+Bot+primary ID, not desktop Git revision. Full remote desktop chat/synchronization, cross-node automatic peer messaging, independent physical nodes, real models and native platforms remain pending.


## Remote primary owner send and durable queue

The remote UI can submit only after the authenticated scoped view advertises `canSend`. The owner enqueues an observed remote primary ID and immutable Bot ID, a full captured Git binding, body (1–16384 bytes), and stable request key. The remote SQLite queue is authoritative, with up to 32 live/pending entries per primary. Exact-key replay returns the already accepted row; a conflicting body/scope/binding is rejected. New queue admission checks the Git identity, and the actual remote daemon task admission transaction rechecks the captured root/repo/HEAD/branch before atomically linking the task ID and queue entry. Existing verified peer inbox and owner queues compete by observed receipt time when both are eligible; no concurrent execution for a busy/unknown Bot. Queue acceptance does not claim provider completion, and an offline/stopped compatible executor leaves the durable row waiting.

The desktop stores its own draft and at most one unconfirmed submission intent under the remote node + canonical root + immutable Bot and primary ID. It persists intent before the SSH call. If the response is lost, the composer blocks further new sends until the user explicitly reconciles the same key, including after renderer reload; an already accepted request cannot be executed twice. A confirmed withdrawal of an unstarted message restores its actual text once and preserves existing draft; uncertainty retains a withdrawal intent. The authoritative remote queue displays running/pending/blocked/unknown independently of actual completed turns. Stop requests target the actual linked task; known failure/cancelled and unresolved executions pause later requests. Explicit resume cannot bypass blocked or unknown entries; a stale Git entry must be withdrawn and requeued against a newly confirmed binding. Old local history and other-node primary IDs remain separate.

Tests: focused service test in `checks/service.test.cjs` covers owner access, FIFO/idempotency, foreign scope, stale admission, failure pause and unknown lease. The actual dual SSH/Electron test in `checks/remote-primary-desktop.cjs` exercises the real renderer and remote daemon, a deterministic local provider, busy FIFO, withdrawal/draft preservation, synthetic IME composition, a real SSH response-discard fixture and renderer reload with exact-key reconciliation. No real provider account or physical remote host is used. At that queue milestone, independent remote task (+) creation remained pending; the subsequent task-context milestone below implements it. Multi-node automatic messaging and native platform/real model acceptance remain future milestones.

The combined desktop regression matrix (including the fixed titlebar/control and minimal peer-receipt UI) passed 32/32 Node tests, Vite build, local Electron team/composer/inbox/sidebar/daemon-restart/memory checks, release validator tests, and staged Tauri backend/terminal smoke. Physical macOS/Windows and real provider session behavior are not claimed.


A lost-before-receipt request whose captured Git revision has changed can be reconciled without getting stuck: under the authoritative SQLite write lock, a matching existing key returns its actual accepted row unchanged; otherwise the service verifies the remote node, canonical root and Git worktree identity before storing a permanent `rejected` receipt with no task ID. The exact same key/body/binding cannot execute even if the old revision later returns. The GUI clears the unconfirmed intent only after this negative receipt and restores the original unsent draft (preserving edits); a new key requires the owner's explicit Send under the newly confirmed binding. Wrong/unverified node/root does not create a tombstone.

Actual final two-OpenSSH/Electron tombstone fixture passed: a connection was deliberately interrupted before submission reached the fixture, Git HEAD advanced, explicit rebind and same-key reconciliation returned `rejected` without task ID, unsent draft restored, and the user's explicit new key launched exactly once. Restarting the real remote daemon and restoring the old Git revision in the disposable repository left the original key rejected; delayed same-key and wrong-node attempts could not launch or expose another node. Actual remote fixture also passed busy three-pending FIFO, exact withdrawal, synthetic candidate IME suppression, failure/stop pause, explicit resume, and a queued stale revision blocked before execution. No physical remote hardware or paid provider was used.


## Independent remote task contexts

The remote catalog exposes only created task session IDs and their creation timestamps under the Bot's existing primary registry entry. The owner explicitly creates a task via that card's + or `uwa session task-create PRIMARY_ID --bot BOT_ID --binding-json=JSON --key KEY --ssh HOST --node NODE_ID`. A task creation does not run the provider or create an additional primary. The service transaction requires the exact observed primary, owner capability, node, canonical workspace and Git binding. The durable create key returns the same result across reconnect and renderer reload; changed Git revision establishes a permanent rejected receipt instead of creating a context. Wrong node/root does not authorize a receipt.

Open a cataloged task via the same pinned view/queue RPCs using its independent task ID rather than primary ID. Direct task turns, durable queue entries, draft, provider session, history and results are isolated by that ID; task admission requires the existing verified queue and repeats the pinned Git checks. All eligible queues and the peer inbox continue sharing the existing conservative per-Bot busy gate, and peer messages still route only to the recipient's unique primary. Failed/cancelled/unknown and stale-base entries use the same existing lane pause, explicit withdrawal/reconciliation/resume rules. The task card row and tab remain distinct from the primary, with a short stable task ID in each label and the complete ID in its tooltip. The task status explicitly indicates that incoming Bot messages still route to the primary; a confirmed execution receipt provides its actual task ID in the status tooltip. Raw events remain available through pinned `uwa task events TASK_ID --after CURSOR --ssh HOST --node NODE_ID`. No accidental deletion or local proxy masquerading. Legacy independent task histories are not changed or migrated. No physical remote hosts or real model behavior are claimed.

Acceptance on the corrected 2.0.16 release source plus the subsequent diagnostic-only commit: 34/34 Node tests (including Tauri error contract) and Vite build passed. Focused SQLite/real tracked-run test covers distinct provider continuation, primary transcript isolation, owner access, unknown lease blocking all Bot lanes (including direct manual CLI admission), and permanent stale create/send receipts. The two real loopback OpenSSH nodes and actual Electron renderer fixture passed a deliberately lost task-create SSH response, complete renderer reload with same-key reconciliation, one registered primary and one created task, task-only transcript, actual task stop/pause/resume queue, unchanged primary/old local record, and no task on the second node despite identical Bot ID/path. Actual pinned CLI after daemon restart retrieved the same task transcript and task-only run IDs/statuses, rejected the wrong node, and confirmed a stale-create receipt remained rejected after restoring its old Git revision. Existing primary FIFO, IME, withdrawal, real lost response, stale-send admission, negative receipt/restart, sender/receiver receipts, remote delegation and workspace guard fixtures passed. All six local Electron sidebar/team/inbox/composer/daemon/memory fixtures and staged Tauri backend/private-state boot/terminal smoke passed. Release and publication validators (3+3), native titlebar synthetic verifier (8) and workflow actionlint passed; the corrected native gate and release marker are unchanged. Unknown execution lease is deterministic fixture expiry, not an independent physical server crash; no real model, physical remote PTY allocation, native macOS or Windows acceptance for the new candidate is claimed.

### Verified primary incoming backlog (read-only)

Existing recent primary history is limited to the newest 20 Bot messages,
which can hide the oldest still-unstarted incoming messages. Current
authenticated `primary.desktopView` adds an independent `incomingQueue`
projection only for the exact owner-verified node, canonical Git workspace,
Bot and registered primary. One transaction counts actual pending messages
with no receiver task, linked to the primary and same route node/root and
recipient, and returns the oldest 20 by stable SQLite insertion order.
Independent task contexts return null; they do not inherit primary incoming
work. No new remote operation, message payload/output, transport envelope,
key, or raw error text is added. Source name is bounded, source kind
identifies local or peer, and only fixed reason codes from the existing
eligibility decision are returned. An earlier unconfirmed execution is
blocked; disabled inbox is manual; a different binding or unconfirmed wake
is not claimed to be an active queue. Overlapping recent message eligibility
is reused in the same transaction rather than repeated Git checks.

The desktop accepts the new summary only on an exact current pin read
(and rechecks pin and returned scope); old 2.0.18 or unverified/legacy
views explicitly mark the summary unavailable rather than zero. The
compact incoming disclosure is separate from user pending sends and has
no send/resume/withdraw/retry button. Opening and polling does not dispatch
new work. The existing primary history, explicit user queue controls,
scope denial and compatibility mode remain unchanged. The runtime hash
changes from `ef47f4c1609de10610cf5a9aeea1bb68353a3ec5caeef244108db9bb62930555`
to `398eaf8ffb9d3d65b7d3b63b3d3c375a90d14a73a2a59e58ab98d24507cb1198`;
the immediate prior source is not silently upgraded or downgraded.

Reproduce the actual dual OpenSSH and Electron fixture:
```sh
UWA_MAINTENANCE_FENCE=1 UWA_CANDIDATE_STAGE=1 UWA_MAINTENANCE_GUI=1 \
  UWA_SCOPED_PEER_GUI=1 UWA_HEADLESS=1 bash checks/scoped-peer-ssh-ci.sh
```
Two real deterministic sender processes submit 21 unique local messages
to a disabled inbox. The oldest is outside the recent history but appears
in the oldest-20 summary. The independent actual owner queue is held and
one pending user message separately withdrawn; explicit fixture-only
inbox setting changes exercise busy and workspace mismatch and simulated
stale heartbeat invokes the actual production unknown/recovery path without
inserting fake task state. A real signed peer message is pending while
its receiver is held, then the explicit fixture release allows that original
message to execute exactly once. The GUI checks exact first ID, independent
count and compact disclosure at 920×600 in light/dark, including refresh
while open. No real user host, model, actual physical disconnection,
arbitrary side effects, package or upgrade is claimed.

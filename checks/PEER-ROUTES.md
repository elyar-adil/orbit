# ORB-080 / ORB-087: explicit one-way cross-node peer routes (CLI)

Ordinary message send remains same-node only and remote delegation proxies remain delegation-only. Cross-node peer messaging is not implicit permission to use SSH or to send to arbitrary registered remote Bots. Each route must be explicitly approved and keyed by both owners (which may be the same person controlling both nodes), with an actual sender, actual recipient, canonical Git worktrees and exact HEAD/branch, and the recipient's already registered primary ID. There is no implicit reverse route or independent-task destination. This uses existing authenticated, host-key-pinned SSH owner transport; no public service port.

## Owner setup

Install/start a compatible Uwa runtime on the destination. Observe each actual node/Bot ID and primary with uwa bot whoami and uwa session primary BOT_ID --root ABSOLUTE_ROOT; observe actual committed workspace with uwa workspace inspect --root ABSOLUTE_ROOT and its Git branch. When querying an SSH node, also pin --node ID. The recipient must explicitly have inbox enabled for the exact canonical root.

Route configuration JSON shape (replace every placeholder with the observed value):

```json
{
  "source": {"nodeId":"SOURCE_NODE_ID","root":"/canonical/source","repoRoot":"/canonical/source","base":"SOURCE_HEAD_SHA","branch":"main","botId":"SOURCE_BOT_ID","primaryId":"SOURCE_PRIMARY_ID"},
  "destination": {"nodeId":"DESTINATION_NODE_ID","root":"/canonical/destination","repoRoot":"/canonical/destination","base":"DESTINATION_HEAD_SHA","branch":"main","botId":"DESTINATION_BOT_ID","primaryId":"DESTINATION_PRIMARY_ID"},
  "target":"OWNER_CONFIGURED_SSH_ALIAS"
}
```

```sh
# On the source, as owner. Public descriptor only.
uwa peer offer --route-json="$(cat route-config.json)" > route-descriptor.json

# Destination owner independently confirms exact public descriptor and
# recipient scope on its own node or through verified, pinned SSH:
uwa peer authorize --route-json="$(cat route-descriptor.json)" --ssh HOST --node DESTINATION_NODE_ID > recipient-approval.json

# Source owner activates only the independently verified recipient approval.
# Obtain the recipient key's SHA256 fingerprint from the intended recipient
# owner through a separate trusted channel (or directly on the known node).
# Do not automatically copy the fingerprint from an unverified SSH response.
uwa peer activate --route-json="$(cat recipient-approval.json)" --fingerprint VERIFIED_SHA256
```

The source owner supplies the SSH alias/port in the original configuration. The public route descriptor contains neither transport alias nor private signing key. The recipient stores the exact source Ed25519 public verification key and scope, generates its own per-route X25519 key, and returns only the recipient public approval key. The source owner explicitly activates that exact approved descriptor/key by supplying the independently verified SHA256 fingerprint of its X25519 SPKI public key; merely offering a route does not make it sendable. The public pairing descriptor intentionally discloses the authorized scope and paths to the two owners, so exchange it through a trusted owner channel and verify the intended recipient key independently. The source refuses a missing/wrong fingerprint or any attempt to replace an already activated key. The encrypted data plane does not make incorrect key approval safe; fingerprint verification is an owner trust decision, not an automatic SSH alias lookup. A compromised recipient private key defeats confidentiality, and this preview does not claim forward secrecy against its later compromise. Configure only a source account that already has owner-authorized SSH access; no automatic sharing of SSH keys or credentials. Each route is one-way; changing an approved Git revision requires a new explicit pairing, never silent rebinding. Owners may inspect uwa peer routes and revoke a route with uwa peer revoke ROUTE_ID on their respective nodes (destination owner may use pinned SSH). Revocation prevents new submissions or new receipt-side claims; it does not cancel an already initiated execution. Revoke both sides if disabling the relationship.

## Task-bound sender

```sh
uwa peer routes
uwa peer send ROUTE_ID --body "Specific bounded message" --key STABLE_KEY
uwa peer get MESSAGE_ID
uwa peer wait MESSAGE_ID
```

Only an active task credential belonging to the exact authorized source Bot and canonical worktree may submit. A scoped CLI guide is provided to that Bot only when its source owner configured a route; this is not proof the destination owner has approved it. Provider permissions are unchanged. Source owner service signs the exact envelope with Ed25519, including source identity/task ID, recipient node/root/Bot/primary/Git, route ID, stable message UUID, key, body, depth and creation time. Same key/body returns the original message; conflicting key reuse fails. The receiver also uniquely reserves the signed route/key independently of UUID, so even a restored source database cannot admit the same key with a newly signed UUID. Bodies are limited to 16 KiB and existing total per-task and chain-depth bounds cover local and remote messages. The source seals the signed envelope with a per-message ephemeral X25519 exchange, HKDF-SHA256 with route/message domain separation, and AES-256-GCM; it persists exactly one ciphertext. Only random message/route IDs, ephemeral public key, nonce, tag, and ciphertext are sent through SSH. Even if the alias now resolves to another trusted SSH host, that host cannot decrypt the message without the explicitly approved destination private key. The actual receipt is authenticated with a separate HKDF-derived HMAC-SHA256 key; a forged completed response cannot finalize the source outbox. Destination verifies encryption and Ed25519 signature and exact paired descriptor, checks current node/workspace/Git and previously observed primary, and inserts a namespaced peer source plus primary message atomically. Synthetic sender IDs cannot collide with any local Bot profile IDs. Actual source name/node/Bot/task provenance is retained in primary view; no forged local sender identity is created.

Source daemon relays one due message at a time; uncertain SSH failures preserve the immutable signed packet. Lost response retries only the same packet. If a source route is disabled or its Git binding changes after an attempted transport, the executor performs receipt-only reconciliation rather than submitting again. If the destination daemon is stopped, acknowledged pending messages remain durable until its existing executor resumes. Accepted messages compete with authorized inbox and owner-queue entries using the existing busy gate. Destination Git binding and opt-in are checked at actual admission; known stale/revoked requests permanently fail or are rejected and cannot execute after the old revision returns. Actual receipt includes unchanged target primary ID, receiver task ID, state and bounded response. Unknown execution is not repeated; only receipt polling may observe its later resolution. Historical receipts remain available through the exact authorized route even if the recipient profile is deleted. Revocation blocks unstarted claims, and deleted or revoked recipients cannot receive late new packets. A queued/accepted/reconcile state is not completion; source wait times out without creating a new request.

This first path is CLI-only. No GUI route creation, automatic cross-node discovery, independent destination task, automatic reverse route, or source-side cancellation is implied. Revocation is not confirmation of cancellation; destination-side owner controls existing unstarted inbox tasks and actual running tasks. The signing, recipient and derived receipt keys are private to their respective OS user's service database and not accessible via task-bound API; Uwa is not an OS sandbox against arbitrary code running as the same user. No real model or physical host is used by the fixture.

## Acceptance (encrypted candidate)

Reproduce the focused actual SSH path with:

    npm ci
    bash checks/peer-ssh-ci.sh

The scenario is shared by the full checks/remote-ssh-ci.sh integration and the lighter targeted dual-listener fixture. The exact encrypted/fingerprint runtime passed 35/35 Node tests, Vite build, staged Tauri private boot/backend/PTY smoke and the targeted actual loopback two-OpenSSH fixture (exit 0). The fixture used a local actual named source Bot and a real remote receiver plus an independent second SSH node with the same Bot ID/path. It captured the actual outbound SSH stdin as ciphertext-only before any remote process, refused unactivated and wrong-fingerprint/key/endpoint authorization, proved a different authorized node with its own X25519 key could not decrypt, rejected modified ciphertext and validly signed same-route/key different UUID, and rejected a forged completed receipt MAC before retrying the lost real acknowledgement. Source transport unavailable and detached daemon restart, destination daemon offline acceptance and restart, actual unique main response/receiver task receipt, stale admission and stale negative receipt after restoring Git all passed. Focused credentials/SQLite tests also prove inner Ed25519 signature/identity forgery, source/recipient scope, unknown receipt reconciliation, revocation and retained receipt after recipient deletion. No private keys logged; fixture bodies and providers are deterministic. The earlier signed-only candidate passed the full existing real SSH/Electron matrix but was deliberately held because plaintext could reach a rebound SSH account; the exact final encrypted candidate did not repeat the heavyweight full Electron matrix while rENDER work was prioritized. No claims about physical SSH machines, actual paid models, remote-to-remote host credentials, OS sandbox against same-user code, native macOS/Windows packaging or competitor performance.

## Local-owner desktop route setup (independent UI-only milestone)

The local Git workspace's Bots sidebar includes **跨节点路由**. It is an owner-management dialog, not a Bot send action. It lists only the current canonical local workspace/node's authoritative incoming/outgoing route rows, distinguishes pending approval, enabled paired (not an online guarantee), stale local revision, and revoked, and supports explicit revocation with the existing warning that already-started work is not cancelled. No private Ed25519/X25519 or receipt key is exported. Existing peer service/channel/runtime and release version are unchanged.

- **Local source → remote recipient:** choose the actual registered local Bot with its unique primary, choose an already-connected committed SSH workspace on a distinct node, explicitly read its authoritative registered Bots over its independently pinned authenticated Server (never legacy fallback), and select an inbox-enabled recipient. Source owner confirms exact one-way nodes/workspaces/Bot IDs/primary/Git scope before preparing the public descriptor. The target owner independently approves it from their own trusted CLI/account or this local-owner GUI on their own machine. Paste only the public approval and separately enter the independently verified target route encryption-key fingerprint (empty input; never auto-filled from the approval). The existing service refuses wrong fingerprint, wrong route or stale identity; no automatic reverse route or automatic message send.
- **Remote source → local recipient:** the remote owner prepares the public offer from their own trusted terminal; the local recipient owner pastes it, explicitly reviews and approves only the current local workspace's actual unique primary, then hands back the public approval/fingerprint via trusted owner exchange. The remote owner must independently verify and activate in its own CLI. Source-side SSH alias/port and credentials still belong to the source node; the desktop never copies credentials to a remote host.
- **Receipt inspection:** enter the persistent message ID returned by the actual source Bot. The local owner dialog reports authoritative same-message state, receiving primary and actual receiver execution ID/result/error when available. Accepted is explicitly not completion; unknown is not a retry. It does not send, cancel, or enumerate unrelated workspace messages. Historical receipts remain queryable after route revocation. The staged matching-runtime remote-owner dialog below also provides receipt lookup; automatic route discovery and a remote outbox list are future work.

The SSH workspace sidebar opens the remote-owner dialog only on a matching, verified Server channel with scoped typed owner operations. Do not silently grant generic owner RPC or widen existing task ACL. Existing installations still need a supported pinned-version lifecycle; real production credentials/hosts remain the user's authorized configuration.

### Actual GUI acceptance

Reproduce with `UWA_PEER_GUI=1 UWA_HEADLESS=1 bash checks/peer-ssh-ci.sh` (or omit UWA_HEADLESS for Xvfb). The exact UI candidate passed this targeted fixture, exit 0. It uses two real disposable OpenSSH listeners with isolated private HOME/service state, same Bot ID and canonical Git root but different node UUIDs/primary IDs, independently verified Server key, fixture-only SSH owner config, and deterministic providers. Actual Electron/IPC tests refuse unpinned destination and declined offer; public-only descriptor; remote owner approval; blank/wrong independent fingerprint rejection then correct activation; genuine target unique-primary task/receipt and result in GUI lookup; explicit local outgoing revoke; wrong incoming public descriptor rejected and explicit local-owner incoming approval. The remote source is prepared/activated in its own CLI and actually sends via its own resident daemon into the GUI-authorized local primary; a renderer reload has no effect on delivery. A further actual remote-origin encrypted send and completed receipt passed after the entire Electron process exited; the receiver observed the exact three fixture messages in order once each, with no UI relay. No actual model account, independently administered physical host, OS-user sandbox, remote source GUI configuration or competitor comparison is claimed. This fixture adds no application runtime/packaging change and can be a future Main gate.

## Staged authenticated remote-owner control / resident peer transport (source only)

This independent, unreleased protocol stage introduces the typed persistent Server owner operations `peer.desktopRoutes`, `peer.desktopOffer`, `peer.desktopAuthorize`, `peer.desktopActivate`, `peer.desktopRevoke`, `peer.desktopGet`. Every operation validates the actual selected node and canonical Git workspace binding inside the owner SQLite transaction. List and receipt views cannot inspect another workspace. An old revision may be listed/revoked by the same canonical owner but cannot be rebound or activated as a new revision. A durable offer key permanently reconciles the same operation (including a revoked route), rather than creating another route after a lost reply. Bot credentials cannot administer routes, and the channel does not expose unrestricted peer service methods, sender credentials or owner-initiated `peer.send`.

The remote source owner must already have its own independently verified Server pin for the target SSH endpoint in its own account (`uwa server trust --ssh HOST --node NODE_ID --fingerprint VERIFIED_SHA256`). The desktop's alias, host trust and private key are never transferred. The owner offer stores that exact Server fingerprint; activation additionally requires the separately verified recipient **X25519 encryption fingerprint**, as before. For these new routes the resident source daemon uses the pinned persistent channel with typed `peer.delivery` (sealed signed packet) and `peer.deliveryReceipt` (same durable receipt). A missing/changed pin or failed channel stays unconfirmed; no fallback to legacy SSH and no new message ID. Existing explicit legacy CLI-created routes keep their prior encrypted transport semantics.

This source stage changes the exact Server manifest/capabilities. It is **not** compatible with an installed released 2.0.18 runtime under the current strict handshake. No automatic upgrade, old-version fallback or public release is claimed. Before shipping, implement authenticated explicit quiescent maintenance for the exact known 2.0.18 runtime with rollback/health and identity/queue preservation. The staged matching-runtime source/target owner GUI requires a separately selected source-owned remote endpoint and blank independent encryption fingerprint entry. Required actual acceptance: two disposable SSH nodes plus desktop pinned to both, source node owns its destination pin, exact real server channel proof, route scope/forgery isolation, delayed offer reply idempotence, actual remote task delivery to destination primary, durable receipt while desktop closed, offline/reconnect and missing/changed pin with no legacy downgrade. The focused service test covers the authoritative SQLite contract and sealed admission/receipt; the actual SSH fixture below adds channel coverage.

### Actual staged typed remote-owner acceptance

`RUNNER_TEMP="$HOME" bash checks/scoped-peer-ssh-ci.sh` exercises the staged
owner RPC and independently resident sender on two actual disposable loopback
OpenSSH listeners. The desktop fixture pins both nodes, but an outgoing
offer is refused until the source account independently configures its own
different SSH alias/credential and pins the recipient. A wrong scope and a
wrong encryption fingerprint are rejected; exact durable offer and recipient
approval retries return the same route, even across owner-call process exits.
A synthetic Bot task, not the owner RPC, submits the same durable message key
twice; its source daemon continues after the launching desktop process ends.
With a controlled transport outage the original message stays pending. Recovery
drops a real encrypted destination reply after submission, then the source
reconciles the same message to the exact target primary and one actual fixture
execution. Recorded source SSH application frames are ciphertext only. Removing
the source Server pin leaves a later peer message unconfirmed without any
outbound attempt or legacy RPC. Revocation, independent re-pinning and the
original offer key do not revive that pending route; historical completed
receipt remains queryable. No GUI, physical remote host, real model,
old-version upgrade or public release is asserted.

### Actual staged remote-owner desktop acceptance

Run `UWA_SCOPED_PEER_GUI=1 UWA_HEADLESS=1 RUNNER_TEMP="$PWD" bash checks/scoped-peer-ssh-ci.sh`.
The script rebuilds the exact renderer before running Electron. The actual headless Electron
fixture passed with both isolated SSH nodes, actual IPC and pinned channels:
the independent source-owned SSH alias and recipient encryption fingerprint
start blank; desktop-only alias, declined authorization and wrong fingerprint
are rejected. An IPC acknowledgement intentionally lost after actual owner
acceptance leaves the durable request key persisted; closing and opening the
dialog, then retrying exactly the same offer returns the same route without
creating a second. The recipient owner approves, the source owner activates,
and an actual task-bound source Bot submits twice with one durable key and
reaches exactly the recipient's primary session once. The GUI shows completed
receipt and real fixture result; both owners can separately revoke their
authorization. This is not a visual/macOS/Tauri or production-provider
acceptance, and existing installed 2.0.18 remains incompatible until a safe
maintenance lifecycle is demonstrated.


## Owner outbox discovery (route-scoped read-only)

Previously the owner had to obtain a message ID from the source Bot's
conversation or CLI output before opening the receipt lookup. Autonomous remote
source tasks can send while the desktop is closed, so a missing ID could make
actual pending/unknown deliveries effectively invisible to their owner.

The **发件记录** action on each outgoing route shows an authoritative source
outbox page, newest insertion first, with the actual durable state, attempted
flag, whether a target receipt is present, whether an error exists, and
update time. A row opens that exact existing message receipt; its message/
source task/target primary and task IDs are collapsed in one disclosure.
The list itself never exposes request keys, bodies, results, raw or sealed
envelopes, signing keys, receipt MAC/key or error text. It distinguishes
accepted (not complete), pending/attempted without confirmed receipt,
reconcile, unknown, completed and other terminal states. No automatic send,
cancellation, delivery or message replay is initiated by opening/refreshing
the list or detail.

`peer.desktopOutbox` is the only new typed remote capability, a read method:
`{binding,routeId,before}` with `before:"latest"` or an exact positive
decimal SQLite rowid cursor. The source owner must present current canonical
node/root/repoRoot/HEAD/branch in the same service transaction; the explicit
route must be an outgoing route with identical source owner workspace. A
revoked or old-revision route is readable only with the same current
workspace ownership as existing historical `peer.desktopGet`, never
rebinding that route to the new revision or enabling send. Bot credentials,
incoming routes, absent or foreign node/workspace routes, stale current Git
binding and malformed cursors fail closed. The route-only index and
`ORDER BY rowid DESC LIMIT 21` return at most 20 rows, one continuation cursor;
new inserts above an observed cursor cannot shift the next page. The typed
desktop transport requires the independently verified exact current Server
pin/runtime/mode before selecting transport and before accepting the validated
small metadata object. Detail requests use that same expected pin. No
compatibility fallback, automatic installation or upgrade. Existing
`peer.desktopGet` remains the authoritative exact receipt read.

The new read capability and backend/service code change the strict **unreleased
source** runtime fingerprint. Test current source matching runtime, and actual
immediate prior source installed in a disposable OpenSSH account:
`UWA_RECOVERY_EXACT_PREVIOUS=1 UWA_RECOVERY_PREVIOUS_REVISION=102c58ff898fee286308b5b06198be34211fdfa4 bash checks/previous-server-ssh-ci.sh`
(the exact commit object must already exist locally). The current channel must
refuse before application frames, old runtime/PID/files unchanged.
The actual published 2.0.18 exact predecessor manifest/capabilities are unchanged:
explicit old GUI primary compatibility only, never Peer outbox or implicit
downgrade.

Acceptance targets:
- Focused real SQLite/service owner test creates more than 20 actual task-bound
  source records (not invented receipt rows); verifies stable paging under a
  new insertion, source-only/actor/foreign/incoming/stale-revision denial,
  minimal keys, and historical revoked route after new Git revision.
- `UWA_SCOPED_PEER_GUI=1 bash checks/scoped-peer-ssh-ci.sh`: two disposable
  real OpenSSH accounts with independently pinned Server identities and
  deterministic local provider fixtures. Source/target task activity is real
  daemon execution, not renderer-simulated. GUI discovers the exact original
  pending message without typing a UUID, the encrypted reply is genuinely
  discarded and source transport held offline while the target executes once,
  list retains pending/unconfirmed original, and after network restoration the
  same ID reports authenticated completion and existing receipt/result.
  Source/target revoke separately; historical read remains; incoming route
  offers no outbox action. Actual 1360px light and 920px dark views no horizontal
  clipping. Local owner manual receipt and outbox independent GUI exercised by
  `UWA_PEER_GUI=1 bash checks/peer-ssh-ci.sh`.
- No claim of physical hosts, paid models, arbitrary external side-effect
  verification, native macOS/Windows packaging, competitor comparison or
  automatic upgrade/release.

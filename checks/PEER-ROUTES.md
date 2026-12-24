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

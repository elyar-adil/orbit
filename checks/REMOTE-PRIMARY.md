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

A separate `SSH Bots` sidebar section is available only for an observed node and committed, pinned Git workspace. The owner explicitly reads the catalog; no local profile or proxy is renamed, copied or treated as a remote Bot. The remote registry is queried in its own Service transaction: node ID, canonical root, canonical Git worktree root, exact HEAD and branch must still match. Only existing scoped primary IDs and minimum identity fields (Bot ID/name/agent) are listed; no implicit primary creation. Selecting a main opens a dedicated scoped tab; a deliberate refresh retrieves up to the latest 20 direct user records and 20 Bot messages with real durable receipts and named provenance. Individual large text fields are visibly clipped to 4096 characters, not deleted; complete source history remains in the remote database. There is no writable composer or remote task action. Errors remove the view's transcript and report that SSH primary is unavailable. Same-node alias uses the same main and tab; changed verified node/path cannot use another node's primary ID. Remote records are not persisted in local IndexedDB.

The actual two-loopback-OpenSSH fixture additionally tests owner RPC catalog/preview with same Bot ID/root in two remote DBs, wrong node/id and stale base rejection. Electron fixture `checks/remote-primary-desktop.cjs` runs under the same actual SSH script, selects remote cards, confirms sender/receipt display, alias/tab stability and different remote node isolation, observes real stale Git failure, and compares original local task record unchanged. No user data or provider account is accessed.

## Deliberately not part of this milestone

The legacy desktop SSH provider task pathway still uses local profiles; it is clearly separated from the authoritative remote catalog. The next milestone must validate exact Git branch/base/root within **actual remote daemon send admission**, persist FIFO/claims/drafts, reconcile disconnect, stop, unknown and restart without duplicate sends, and provide real task creation and fully interactive desktop primary chat. This existing CLI primary start explicitly binds node+canonical path+Bot+primary ID, not desktop Git revision. Full remote desktop chat/synchronization, cross-node automatic peer messaging, independent physical nodes, real models and native platforms remain pending.

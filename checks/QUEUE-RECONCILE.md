# ORB-025 / ORB-083 — local original queue admission reconciliation (partial)

A renderer can disappear between durable admission intent and the return of a
runtime task ID. Previously the queue safely paused this item, but had no way to
reattach its known original execution if that acknowledgement never arrived.
Unlike a retry, the local owner `task.request` lookup uses the **existing**
`daemon_requests` key-to-task relation. It is not a mutation/admission method,
not available to Bot credentials or the remote Server channel, and requires
exact local desktop origin, named Bot, session and canonical workspace scope.
A missing receipt is not proof the request cannot be admitted later.

For a local solo conversation, startup or explicit **核对** on the unconfirmed
queue item checks the original stable key. Only a verified running/cancelling
or terminal task is reattached to its original task/event cursor. An unknown
or missing receipt stays paused; no fresh key, provider start or replay of the
user operation is issued. The original input is tagged with its queue item ID
before admission, so a new-cache lost acknowledgement recovers missing input
without repeating the user log when it already exists. Following queued messages
remain paused until explicit user confirmation. Prior caches still use existing
request-key mappings; no schema migration, new SSH capability or release change.

Reproduce:

```sh
npm ci
npm test
npm run build
xvfb-run -a node_modules/.bin/electron --no-sandbox checks/queue-reconcile-desktop.cjs
xvfb-run -a node checks/composer-desktop.cjs
xvfb-run -a node checks/daemon-desktop.cjs
```

The real Electron fixture exercises the primary-conversation UI with a
disposable provider adapter, separate local
workspace directory, detached daemon and SQLite. At the cache-only lost-ack
boundary it seeds the persisted sending intent without the task ID, while the
original provider tasks are truly admitted via the daemon. It verifies an active
original across two renderer reloads, completed original after detached daemon
stop/start, mismatched Bot/session/workspace rejection, missing key/duplicate
checks without replay, original user/result entries exactly once in cache and
visible transcript, and exact provider launch and written side-effect counts.
Existing stale-lease service fixture also checks matching original query returns
unknown without another launch; task-bound credential owner lookup is rejected.

This is narrow local solo-queue recovery; other local work/task flows, legacy SSH
and remote server queues retain their existing paths. Arbitrary provider tool
side effects, external services, real provider/network crashes and full ORB-025
reconciliation/attempt audit remain separate work. A terminal process outcome
is not proof that no side effects occurred; this change does not authorize any
new retry or send.

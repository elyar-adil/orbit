# ORB-030 / ORB-104 — durable owner execution tree (partial)

Open the desktop cross-project inbox. The execution section now groups the
owner service's `task.list` and `delegate.list` records by actual parent task
ID. A receipt is not confused with an execution: a pending delegation has no
confirmed worker ID, and a remote job's child ID is never joined to a local task.
The locally verified worker (if present) appears once under its receipt instead
of another root. Active and uncertain parents sort first; a search for child ID,
receipt ID, input, worker or state retains the corresponding parent. Active
parents and the first visible parent with delegations reveal child rows directly.
Native disclosure state and keyboard focus remain stable across refreshes.
Technical metadata has its own collapsed disclosure. The displayed outcome
is the durable delegation receipt, not a provider's self-reported status.

Expand a receipt to see separate input/result and any error. Open its separate
Details disclosure to see source/recipient, execution and receipt IDs,
node/workspace (where recorded), verification command and outcome, result
hashes and retry lineage. The parent Details similarly contains full task
metadata, without burying the child rows under technical information. Cancel
queued/running delegation only via the existing owner `delegate.cancel` RPC after confirmation. A known failure/cancellation
may be retried only by the original active parent with a new key; there is no
new desktop owner retry capability. An unknown outcome explicitly requires
reconciliation. The UI does not change service admission, create a task, replay
a request, or install a runtime. The current executor supports one-level
owner-enabled delegations; this is not recursive delegation support.

Reproduce from a clean local checkout:

```sh
npm ci
npm test
npm run build
xvfb-run -a node_modules/.bin/electron --no-sandbox checks/task-tree-desktop.cjs
```

On headless Linux without Xvfb, use `--headless --disable-gpu --ozone-platform=headless`
instead. The actual fixture uses a disposable Git repo, deterministic local
provider adapter, real task-bound CLI and dedicated detached daemon/SQLite. It
creates three delegation receipts, one verified, one running and one pending;
checks the actual durable IDs, verification hash and recipient in the rendered
inbox; refuses then authorizes a queued cancellation, authorizes active
cancellation, checks the actual persisted final states, and checks search,
keyboard toggling, hidden metadata, disclosure and live focus preservation.
The service regression also verifies the tree
with actual completed/failed/cancelled worker records and unchanged source
workspace. Real models, remote desktop task-tree viewing, physical machines and
native platform visual behavior remain for separate verification.

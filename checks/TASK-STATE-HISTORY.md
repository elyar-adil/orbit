# ORB-025 / ORB-083 / ORB-094 — local observed execution-state history (partial)

A task's current status previously overwrote the past: when an expired lease
became unknown and a surviving executor subsequently restored running, the
uncertainty could disappear. The additive `task_state_events` journal records
local task admission and actual state transitions with SQLite triggers in the
**same transaction** as the underlying task row. Heartbeats that do not change
state do not append records. A monotonic sequence orders events even when
observation timestamps match or clocks change. Admission is the service's
accepted task record, not proof that the provider process started. A terminal
state is the service's observed execution outcome, not proof of external side
effects, successful code delivery or a safe retry.

The current task UUID is the real execution identity; no inferred retry lineage
or new attempt is introduced. No provider tool input/output, credential, prompt,
raw diagnostic, or filesystem state is added to this journal. A legacy task has
no fabricated initial event. Its subsequent actual transitions are shown with an
explicit incomplete-history label. The existing maintenance fence performs no
schema writes for an old sealed database and reports audit unavailable if the
journal did not exist. No automatic retention deletion is introduced; records
remain in the owner's private local database. Reads use an indexed stable
sequence cursor, default 20 and maximum 50 entries per page; older pages remain
accessible without an unbounded response. Append-only describes the app's
recording behavior, not cryptographic tamper-proof storage against the OS owner.

The local owner `task.stateHistory` read checks the exact stored task ID, Bot,
session and workspace. It never opens the workspace path, which may no longer
exist. Task-bound Bot credentials, mismatched scope and legacy SSH target rows
are rejected. No remote Server capability or runtime swap is added.

In the cross-project execution tree, open the original task or verified local
worker's Details and choose **执行状态记录**. It loads only on demand and offers
older pages or latest/refresh. A live tree repaint preserves the selected page
and disclosure. Unknown status is shown as pending reconciliation; history
never starts, retries, cancels or otherwise changes an execution. Raw IDs remain
in technical details rather than the normal compact task-tree rows.

Reproduce:

```sh
npm ci
npm test
npm run build
xvfb-run -a node_modules/.bin/electron --no-sandbox checks/task-tree-desktop.cjs
```

Existing actual CLI fixture executes completed, failed and cancelled runs and
checks the stored transition sequences, scope denial, repeat-read stability and
paged evidence. The existing stale-lease service fixture checks actual SQLite
state changes from running → unknown → running → failed without a second
launch. A disposable old-schema fixture verifies no fabricated legacy
admission, no schema DDL while sealed, transaction rollback without journal
entries, no history for a legacy SSH target, and bounded 50+6 pages over 56
actual synthetic SQLite transitions. The real Electron/daemon task-tree fixture
checks default hidden history, completed worker observation and actual
running → cancelling → cancelled worker history across live refresh, with
unchanged keyboard disclosure/focus, confirmed cancellation and light/dark
layout. No real provider, native Mac/Windows, remote history or generalized
side-effect/attempt lineage audit is claimed.

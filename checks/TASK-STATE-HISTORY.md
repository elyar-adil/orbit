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
are rejected. This local read does not itself add any remote Server capability or runtime swap.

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
layout. This local fixture does not claim a real model provider, native Mac/Windows, remote history or generalized
side-effect/attempt lineage audit. Remote coverage is tracked separately below.

### Current pinned remote Server task history

The read-only `primary.taskStateHistory` capability exposes the **existing**
durable task_state_events rows on the authoritative remote Server. It accepts
only a task visible in the exact registered primary or independent task
session, including the actual received Bot message's linked execution. Its
SQLite transaction checks session, Bot, canonical root, node, current Git
repository/HEAD/branch, and actual turn or inbox linkage. A UUID alone,
another Bot/session/root/node, or Bot credential grants no read. At most
20 observed transitions per page, ascending sequence with an exclusive
earlier cursor. Return only current state, coverage flag, scope and state
rows; no prompts, output, provider credentials or inferred side effects.
Legacy records retain their actual coverage; no history is fabricated.

The desktop exposes a quiet on-demand receipt action when its current
Server and conversation are independently verified. It rechecks exact pin
including creation, current mode, runtime and scope before transport and
before accepting data. The compact dialog shows observed transitions,
times, explicit evidence limitations and earlier/latest pages. No automatic
history request, resend, cancellation or provider execution is added.
Stale results after closing/changing scope or lost verified state are
discarded. Explicit published 2.0.18 compatibility retains its old capability
transcript and primary/queue operations but does not expose this action.
No fallback or automatic upgrade: this source changes the runtime fingerprint
from `9b823602d0f10b7688bb5c8fe3bdcd32ae37c081d1533a7b619362651aa916aa`
to `ef47f4c1609de10610cf5a9aeea1bb68353a3ec5caeef244108db9bb62930555`.
The immediate previous source and exact 2.0.18 are independent fixtures;
neither installed runtime is replaced.

Reproduce against the real disposable loopback OpenSSH dual-node and
Electron gate:
```sh
UWA_MAINTENANCE_FENCE=1 UWA_CANDIDATE_STAGE=1 UWA_MAINTENANCE_GUI=1 \
  UWA_SCOPED_PEER_GUI=1 UWA_HEADLESS=1 bash checks/scoped-peer-ssh-ci.sh
```
The fixture launches three actual deterministic provider processes, verifies
completed and explicit cancellation, and simulates stale leases by advancing
only the disposable execution's persisted heartbeat timestamp. The actual
service expiry and still-resident heartbeat paths record unknown/recovered
transitions; no history or state rows are inserted directly. Repetition
exercises the 20-row cursor and comparison with authoritative SQLite rows.
This simulates stale lease observation, not physical disconnection or proof
of external side effects. The desktop opens existing message history without
entering an ID and verifies the provider start count remains three. A real
peer inbox's linked execution is also queried. This is Linux disposable
fixture evidence, not a real user host, physical macOS/Windows or a model API.

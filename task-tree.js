// Owner projection only: link durable execution receipts, never match on names
// or infer local executions from task IDs issued by a different node.
const labels = {
  queued: "排队中", running: "运行中", cancelling: "取消中", completed: "已完成",
  failed: "失败", cancelled: "已取消", rejected: "已拒绝", unknown: "待核对",
};
const origins = { delegation: "委派执行", "bot-inbox": "Bot 来信", desktop: "桌面", cli: "CLI" };
const stateLabel = state => labels[state] || state || "未确认";
export function executionTree(tasks, delegations, names, query = "") {
  const byId = new Map(tasks.map(task => [task.id, task]));
  const children = new Set();
  const parents = new Map(tasks.map(task => [task.id, { id: task.id, task, children: [] }]));
  for (const receipt of delegations) {
    let parent = parents.get(receipt.parentTaskId);
    if (!parent) {
      parent = { id: receipt.parentTaskId, task: null, children: [] };
      parents.set(parent.id, parent);
    }
    const task = !receipt.remoteBinding && receipt.childTaskId ? byId.get(receipt.childTaskId) : null;
    // The stored relationship is authoritative. A missing execution is not a
    // failure; queued work and remote jobs may have no local execution row.
    const child = task && task.botId === receipt.recipientId && task.origin === "delegation" &&
      task.id !== parent.id ? task : null;
    if (child) children.add(child.id);
    parent.children.push({ receipt, task: child });
  }
  const needle = query.trim().toLowerCase();
  const text = value => String(value ?? "").toLowerCase();
  const matches = values => values.some(value => text(value).includes(needle));
  const taskMatches = task => task && matches([task.id, task.botId, names.get(task.botId),
    task.agent, task.root, task.target, task.state, stateLabel(task.state), task.origin,
    origins[task.origin], task.sessionId]);
  const receiptMatches = r => matches([r.id, r.parentTaskId, r.childTaskId, r.retryOf,
    r.recipientId, names.get(r.recipientId), r.senderId, names.get(r.senderId), r.body,
    r.state, stateLabel(r.state), r.remoteBinding?.nodeId, r.remoteBinding?.root,
    r.remoteBinding?.botId, r.result?.childTaskId, r.error]);
  const attention = parent => ["running", "cancelling", "unknown"].includes(parent.task?.state) ||
    parent.children.some(c => ["queued", "running", "cancelling", "unknown"].includes(c.receipt.state));
  return [...parents.values()].filter(parent =>
    // Workers cannot delegate in the current service; retain a parent if a
    // future service records children of its own, rather than lose evidence.
    (!children.has(parent.id) || parent.children.length) &&
    (!needle || taskMatches(parent.task) || parent.children.some(c => receiptMatches(c.receipt) || taskMatches(c.task))))
    .sort((a, b) => Number(attention(b)) - Number(attention(a)));
}
function el(parent, tag, text, cls) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = String(text);
  if (cls) node.className = cls;
  parent.append(node);
  return node;
}
function status(parent, state) {
  const node = el(parent, "span", stateLabel(state), "execution-state");
  node.dataset.state = state || "unknown";
}
function field(parent, label, value) {
  if (value == null || value === "") return;
  const line = el(parent, "div", null, "execution-field");
  el(line, "span", label);
  el(line, "span", value);
}
function toggle(parent, id, open, title) {
  const details = el(parent, "details", null, "execution-disclosure");
  details.open = open.has(id);
  details.ontoggle = () => {
    if (details.isConnected) {
      if (details.open) open.add(id); else open.delete(id);
    }
  };
  const summary = el(details, "summary", null, "execution-summary");
  el(summary, "span", title, "execution-title");
  return { details, summary };
}
function action(parent, label, onClick) {
  const button = el(parent, "button", label, "execution-action");
  button.type = "button";
  button.onclick = async () => {
    button.disabled = true;
    try { await onClick(); } finally { if (button.isConnected) button.disabled = false; }
  };
}
export function renderExecutionTree(host, roots, names, open, { stop, cancel }) {
  host.replaceChildren();
  const name = id => names.get(id) || id;
  const count = roots.reduce((n, parent) => n + parent.children.length, 0);
  el(host, "label", `执行记录 · ${roots.length} 个根任务 · ${count} 次委派`);
  if (!roots.length) el(host, "small", "没有匹配的执行记录");
  for (const parent of roots.slice(0, 100)) {
    const task = parent.task;
    const { details, summary } = toggle(host, `task:${parent.id}`, open,
      task ? name(task.botId) || task.agent : "父任务记录不可用");
    details.dataset.taskId = parent.id;
    summary.title = [parent.id, task?.root, task?.target].filter(Boolean).join(" · ");
    if (task) el(summary, "span", `${origins[task.origin] || task.origin} · ${parent.id.slice(0, 8)}`, "execution-count");
    if (parent.children.length) {
      const waiting = parent.children.filter(c => c.receipt.state === "queued").length;
      el(summary, "span", `${parent.children.length} 次委派${waiting ? ` · ${waiting} 排队` : ""}`, "execution-count");
    }
    status(summary, task?.state);
    const info = el(details, "div", null, "execution-info");
    field(info, "任务 ID", parent.id);
    if (task) {
      field(info, "来源", origins[task.origin] || task.origin);
      field(info, "执行位置", task.target || "本机");
      field(info, "工作区", task.root);
      field(info, "会话 ID", task.sessionId);
      field(info, "退出码", task.exitCode);
      field(info, "错误", task.error);
      if (task.state === "running") action(info, "停止任务", () => stop(task));
    }
    if (!parent.children.length) continue;
    const branch = el(details, "div", null, "execution-children");
    for (const { receipt: r, task: child } of parent.children) {
      const { details: entry, summary: head } = toggle(branch, `delegation:${r.id}`, open, name(r.recipientId));
      entry.dataset.delegationId = r.id;
      head.title = r.id;
      el(head, "span", r.body, "execution-preview");
      el(head, "span", r.remoteBinding ? "SSH" : "本机", "execution-count");
      status(head, r.state);
      const body = el(entry, "div", null, "execution-info");
      field(body, "委派来源", name(r.senderId));
      field(body, "委派 ID", r.id);
      field(body, "父任务 ID", r.parentTaskId);
      field(body, "子任务 ID", r.childTaskId || r.result?.childTaskId || "尚无确认的运行 ID");
      if (r.remoteBinding) {
        field(body, "节点 ID", r.remoteBinding.nodeId);
        field(body, "远端 Bot ID", r.remoteBinding.botId);
        field(body, "远端工作区", r.remoteBinding.root);
        field(body, "远端 Job ID", r.id);
      } else if (child) {
        field(body, "子任务状态", stateLabel(child.state));
        field(body, "独立工作区", child.root);
      }
      field(body, "重试自", r.retryOf);
      field(body, "验证命令", JSON.stringify(r.checkArgv));
      field(body, "输入", r.body);
      field(body, "错误", r.error);
      if (r.result) {
        field(body, "结果", r.result.workerReply);
        field(body, "验证输出", r.result.checkOutput);
        field(body, "执行退出码", r.result.workerExitCode);
        field(body, "验证退出码", r.result.checkExitCode);
        field(body, "基线 SHA", r.result.base);
        field(body, "结果 SHA", r.result.head);
        field(body, "Diff SHA-256", r.result.diffSha256);
      }
      if (["queued", "running"].includes(r.state)) action(body, "取消委派", () => cancel(r));
      if (["cancelled", "failed"].includes(r.state)) el(body, "small", "重试只能由原父任务发起。");
      if (r.state === "unknown") el(body, "small", "执行结果未确认，先核对再重试。");
    }
  }
  if (roots.length > 100) el(host, "small", "最多显示 100 个根任务，待处理任务优先，可搜索其余记录。");
}

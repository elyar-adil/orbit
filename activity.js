export function recordTool(log, calls, event, now = Date.now()) {
  const tool = typeof event === "string" ? { name: event } : event;
  const previous = tool.id && calls.get(tool.id);
  if (previous) {
    Object.assign(previous.tool, tool);
    if (tool.status && tool.status !== "running")
      previous.tool.duration ??= now - previous.time;
    return;
  }
  const item = { kind: "tool", body: tool.name || "工具", time: now, tool };
  if (tool.id) calls.set(tool.id, item);
  log.push(item);
}
function kind(t) {
  if (
    t.command ||
    /^(bash|shell|command_execution|run_shell_command)$/i.test(t.name)
  )
    return "命令";
  if (/^(read|read_file|readfile)$/i.test(t.name)) return "读取";
  if (/edit|write|patch|file_change/i.test(t.name)) return "修改";
  if (/search|grep|glob/i.test(t.name)) return "搜索";
  return "工具";
}
export function activitySummary(items) {
  const counts = new Map();
  for (const item of items) {
    const key = kind(item.tool || { name: item.body });
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const labels = {
    命令: "条命令",
    读取: "次读取",
    修改: "次修改",
    搜索: "次搜索",
    工具: "次工具调用",
  };
  return [...counts].map(([k, n]) => n + " " + labels[k]).join(" · ");
}
function element(parent, tag, text) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  parent.append(node);
  return node;
}
function disclosure(parent, state, key) {
  const d = element(parent, "details");
  d.open = !!state[key];
  d.ontoggle = () => {
    state[key] = d.open;
  };
  return d;
}
export function activity(log, items) {
  const group = disclosure(log, items[0], "expanded");
  group.className = "toolLog";
  const heading = element(group, "summary", activitySummary(items));
  const failures = items.filter((m) => m.tool?.status === "failed").length;
  if (failures)
    element(heading, "small", failures + " 失败").className = "failed";
  for (const m of items) {
    const t = m.tool || { name: m.body };
    const entry = disclosure(group, m, "detailOpen");
    const title = element(entry, "summary");
    element(title, "small", kind(t));
    element(title, "u", t.command || t.path || t.name);
    const info = [];
    if (t.status === "running") info.push("执行中");
    if (t.status === "failed") info.push("失败");
    if (t.status === "stopped") info.push("中断");
    if (t.code != null) info.push("退出码 " + t.code);
    if (t.duration != null) info.push((t.duration / 1000).toFixed(1) + " s");
    if (info.length)
      element(title, "small", info.join(" · ")).className =
        t.status === "failed" ? "failed" : "";
    if (t.command || t.path)
      element(entry, "pre", t.command || t.path).className = "toolInput";
    if (t.output) element(entry, "pre", t.output);
    if (t.image) {
      const img = element(entry, "img");
      img.src = t.image;
      img.alt = "工具返回的图片";
      img.onclick = () => img.classList.toggle("large");
    }
    if (!t.output && !t.image)
      element(
        entry,
        "small",
        t.status === "running" ? "等待返回…" : "没有可显示的输出",
      );
  }
}

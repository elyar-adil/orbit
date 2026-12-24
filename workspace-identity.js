// Pinned SSH workspaces are keyed by identity rather than a movable SSH alias.
// Keep the old format for local or unverified legacy workspaces; never silently
// migrate their sessions to a newly observed node.
export function workspaceKey(project) {
  const b = project.target && project.binding;
  return JSON.stringify(
    b ? ["node", b.nodeId, b.root] : [project.target, project.port, project.root],
  );
}
export function remoteLabel(project) {
  if (!project.target) return "本地";
  return project.target + (project.binding
    ? " · 节点 " + project.binding.nodeId.slice(0, 8)
    : " · 未绑定节点");
}
export function revisionChanged(before, after) {
  return !!before && !!after &&
    (before.base !== after.base || before.branch !== after.branch || before.repoRoot !== after.repoRoot);
}

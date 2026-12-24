// Owner-observed node resources and revision-pinned workspace reads.
// Resource values are measurements reported by the current OS/driver, not
// an assumed host inventory or a guarantee of allocatable capacity.
const os = require("node:os");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const { service } = require("./service.cjs");
const hash = (value) => createHash("sha256").update(value).digest("hex");
function command(bin, args, timeout = 2500) {
  try {
    return execFileSync(bin, args, {
      encoding: "utf8",
      timeout,
      maxBuffer: 256 * 1024,
      windowsHide: true,
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    return null;
  }
}
function gpuInfo() {
  const nv = command("nvidia-smi", [
    "--query-gpu=name,memory.total,memory.free",
    "--format=csv,noheader,nounits",
  ]);
  if (nv !== null) {
    const devices = nv
      .trim()
      .split(/\r?\n/)
      .map((line) => {
        const m = line.match(/^(.*),\s*(\d+),\s*(\d+)\s*$/);
        if (!m) return null;
        return {
          name: m[1].trim(),
          totalBytes: Number(m[2]) * 1024 * 1024,
          freeBytes: Number(m[3]) * 1024 * 1024,
        };
      })
      .filter(Boolean);
    if (devices.length)
      return { status: "reported", source: "nvidia-smi", devices };
  }
  if (process.platform === "linux") {
    const pci = command("lspci", ["-nn"]);
    if (pci !== null) {
      const devices = pci
        .trim()
        .split(/\r?\n/)
        .filter((x) =>
          /VGA compatible controller|3D controller|Display controller/i.test(x),
        )
        .map((x) => ({
          name: x.replace(
            /^.*?(?:VGA compatible controller|3D controller|Display controller)[^:]*:\s*/i,
            "",
          ),
          totalBytes: null,
          freeBytes: null,
        }));
      if (devices.length)
        return {
          status: "reported",
          source: "lspci (adapter presence only)",
          devices,
        };
    }
  }
  if (process.platform === "darwin") {
    const text = command(
      "system_profiler",
      ["SPDisplaysDataType", "-json"],
      5000,
    );
    if (text)
      try {
        const devices = (JSON.parse(text).SPDisplaysDataType || [])
          .map((x) => ({
            name: x.sppci_model || x._name,
            totalBytes: null,
            freeBytes: null,
          }))
          .filter((x) => x.name);
        if (devices.length)
          return {
            status: "reported",
            source: "system_profiler (adapter presence only)",
            devices,
          };
      } catch {}
  }
  if (process.platform === "win32") {
    const text = command(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "@(Get-CimInstance Win32_VideoController | Select-Object Name) | ConvertTo-Json -Compress",
      ],
      5000,
    );
    if (text)
      try {
        const data = JSON.parse(text);
        const devices = (Array.isArray(data) ? data : [data])
          .filter((x) => x?.Name)
          .map((x) => ({ name: x.Name, totalBytes: null, freeBytes: null }));
        if (devices.length)
          return {
            status: "reported",
            source: "Win32_VideoController (adapter presence only)",
            devices,
          };
      } catch {}
  }
  return { status: "unknown", source: null, devices: [] };
}
function nodeInfo() {
  const { nodeId } = service("bot.whoami");
  const cpu = os.cpus();
  return {
    nodeId,
    observedAt: new Date().toISOString(),
    platform: process.platform,
    arch: process.arch,
    cpu: {
      logical: cpu.length || null,
      available: os.availableParallelism(),
      model: cpu[0]?.model || null,
    },
    memory: {
      osTotalBytes: os.totalmem(),
      osFreeBytes: os.freemem(),
      processLimitBytes: process.constrainedMemory?.() || null,
      processAvailableBytes: process.availableMemory?.() ?? null,
    },
    gpu: gpuInfo(),
  };
}
function workspaceKey(nodeId, root) {
  return hash(JSON.stringify([nodeId, root]));
}
function revisionKey(nodeId, root, base) {
  return hash(JSON.stringify([nodeId, root, base]));
}
function git(root, ...args) {
  return execFileSync("git", ["-C", root, ...args], {
    encoding: "utf8",
    timeout: 10000,
    maxBuffer: 2 * 1024 * 1024,
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}
function workspaceInfo(root, base) {
  if (typeof root !== "string" || !path.isAbsolute(root))
    throw Error("Absolute workspace root required");
  root = fs.realpathSync(root);
  if (!fs.statSync(root).isDirectory())
    throw Error("Workspace must be a directory");
  const top = fs.realpathSync(git(root, "rev-parse", "--show-toplevel"));
  if (root !== top) throw Error("Workspace must be the Git worktree root");
  const head = git(root, "rev-parse", "--verify", "HEAD");
  if (base !== undefined && base !== head)
    throw Error("Workspace Git base changed; inspect again before accessing");
  const { nodeId } = service("bot.whoami");
  return {
    nodeId,
    root,
    base: head,
    workspaceKey: workspaceKey(nodeId, root),
    revisionKey: revisionKey(nodeId, root, head),
  };
}
function workspaceRead(root, base, relative) {
  if (typeof base !== "string" || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(base))
    throw Error("Exact workspace base required");
  const info = workspaceInfo(root, base);
  if (
    typeof relative !== "string" ||
    !relative ||
    path.isAbsolute(relative) ||
    relative.includes("\0")
  )
    throw Error("Relative file path required");
  const file = fs.realpathSync(path.resolve(info.root, relative));
  const rel = path.relative(info.root, file);
  if (
    !rel ||
    rel === ".." ||
    rel.startsWith(".." + path.sep) ||
    path.isAbsolute(rel)
  )
    throw Error("File is outside pinned workspace");
  const stat = fs.statSync(file);
  if (!stat.isFile() || stat.size > 2 * 1024 * 1024)
    throw Error("File must be regular and at most 2 MiB");
  const bytes = fs.readFileSync(file);
  if (bytes.length > 2 * 1024 * 1024)
    throw Error("File grew beyond read limit");
  const body = new TextDecoder("utf8", { fatal: true }).decode(bytes);
  workspaceInfo(info.root, base);
  return { ...info, path: relative, body, version: hash(bytes) };
}
function workspaceStatus(root, base) {
  if (typeof base !== "string" || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(base))
    throw Error("Exact workspace base required");
  const info = workspaceInfo(root, base);
  const status = git(info.root, "status", "--porcelain=v1");
  workspaceInfo(info.root, base);
  return { ...info, status };
}
function nodeBindings() {
  const nodes = new Map();
  for (const bot of service("bot.list")) {
    const b = bot.remote;
    if (!b) continue;
    if (!nodes.has(b.nodeId))
      nodes.set(b.nodeId, { nodeId: b.nodeId, routes: [], workspaces: [] });
    const n = nodes.get(b.nodeId);
    if (!n.routes.some((r) => r.target === b.target && r.port === b.port))
      n.routes.push({ target: b.target, port: b.port });
    const id = workspaceKey(b.nodeId, b.root);
    const rev = revisionKey(b.nodeId, b.root, b.base);
    let workspace = n.workspaces.find((w) => w.revisionKey === rev);
    if (!workspace) {
      workspace = {
        workspaceKey: id,
        revisionKey: rev,
        nodeId: b.nodeId,
        root: b.root,
        base: b.base,
        bots: [],
      };
      n.workspaces.push(workspace);
    }
    workspace.bots.push({ id: bot.id, name: bot.name });
  }
  return [...nodes.values()];
}
async function nodeList(probe) {
  const local = nodeInfo(),
    remote = nodeBindings();
  const output = [
    {
      nodeId: local.nodeId,
      observedAt: local.observedAt,
      resources: local,
      status: "reachable",
      local: true,
      routes: [],
      workspaces: [],
    },
  ];
  for (const node of remote)
    output.push({
      ...node,
      status: "unverified",
      local: false,
      resources: null,
    });
  if (probe) {
    let index = 1;
    async function next() {
      while (index < output.length) {
        const row = output[index++];
        const errors = [];
        for (const route of row.routes)
          try {
            const result = await require("./remote-daemon.cjs").remoteRpc(
              route.target,
              route.port,
              ["node", "info"],
              row.nodeId,
            );
            if (
              result.nodeId !== row.nodeId ||
              result.result.nodeId !== row.nodeId
            )
              throw Error("Pinned node identity mismatch");
            row.status = "reachable";
            row.resources = result.result;
            row.observedAt = result.result.observedAt;
            row.route = route;
            break;
          } catch (error) {
            errors.push({ target: route.target, error: error.message });
          }
        if (row.status !== "reachable") {
          row.status = "unverified";
          row.probeErrors = errors;
          row.checkedAt = new Date().toISOString();
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(3, remote.length) }, next));
  }
  return output;
}
module.exports = {
  nodeInfo,
  nodeList,
  nodeBindings,
  workspaceInfo,
  workspaceRead,
  workspaceStatus,
  workspaceKey,
  revisionKey,
};

const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path"),
  { randomUUID } = require("node:crypto");
const config = () =>
  process.env.ORBIT_SSH_CONFIG || path.join(os.homedir(), ".ssh", "config");
function read(file) {
  try {
    return fs.readFileSync(file, "utf8");
  } catch (e) {
    if (e.code === "ENOENT") return "";
    throw e;
  }
}
function hosts() {
  const aliases = new Map(),
    seen = new Set();
  function scan(file, depth) {
    if (depth > 16 || seen.has(file)) return;
    seen.add(file);
    for (const line of read(file).split(/\r?\n/)) {
      const m = line.match(/^\s*(host|include)(?:\s*=\s*|\s+)(.*)$/i);
      if (!m) continue;
      for (const token of m[2].match(/"[^"]*"|[^\s]+/g) || []) {
        if (token.startsWith("#")) break;
        const name = token.replace(/^"|"$/g, "");
        if (m[1].toLowerCase() === "host") {
          if (/^[a-zA-Z0-9_][\w.-]*$/.test(name))
            aliases.set(name.toLowerCase(), name);
        } else {
          const full = path.resolve(
            path.dirname(config()),
            name.replace(/^~(?=\/)/, () => os.homedir()),
          );
          for (const entry of fs.globSync(full.replaceAll("\\", "/")))
            if (fs.statSync(entry).isFile()) scan(entry, depth + 1);
        }
      }
    }
  }
  scan(config(), 0);
  return { path: config(), hosts: [...aliases.values()].sort() };
}
function saveHost({ alias, hostname, user = "", port = "", identity = "" }) {
  if (!/^[a-zA-Z0-9_][\w.-]*$/.test(alias))
    throw Error("别名仅支持字母、数字、点、下划线和短横线");
  if (!/^[a-zA-Z0-9_:][a-zA-Z0-9.:-]*$/.test(hostname))
    throw Error("请输入域名或 IP 地址");
  if (user && !/^[\w.@-]+$/.test(user)) throw Error("用户名无效");
  if (port && (!/^[1-9]\d{0,4}$/.test(port) || +port > 65535))
    throw Error("端口无效");
  if (identity && /["\x00-\x1F]/.test(identity)) throw Error("密钥路径无效");
  const file = config();
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  if (fs.existsSync(file) && !fs.lstatSync(file).isFile())
    throw Error("请在原文件中编辑符号链接配置");
  const old = read(file);
  if (hosts().hosts.some((x) => x.toLowerCase() === alias.toLowerCase()))
    throw Error("SSH 别名已存在");
  const nl = old.includes("\r\n") ? "\r\n" : "\n";
  const lines = ["Host " + alias, "    HostName " + hostname];
  if (user) lines.push("    User " + user);
  if (port) lines.push("    Port " + port);
  if (identity)
    lines.push('    IdentityFile "' + identity.replaceAll("\\", "/") + '"');
  // Specific values must precede Host * defaults, while global options remain global.
  const pos = old.search(/^[ \t]*(?:Host|Match)[ \t=]/im);
  const head = pos < 0 ? old : old.slice(0, pos);
  const next =
    head +
    (head && !head.endsWith("\n") ? nl : "") +
    lines.join(nl) +
    nl +
    nl +
    old.slice(head.length);
  const tmp = file + ".orbit-" + randomUUID();
  try {
    fs.writeFileSync(tmp, next, { mode: 0o600, flag: "wx" });
    if (read(file) !== old) throw Error("配置已变化，请重试");
    fs.renameSync(tmp, file);
  } finally {
    if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
  }
  return alias;
}
module.exports = { hosts, saveHost };

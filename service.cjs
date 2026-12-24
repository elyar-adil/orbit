// Local Service API, shared by CLI and both desktop backends.
// No listener or external account is needed; access follows the OS user.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { randomUUID, randomBytes, createHash } = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");
const engines = ["codex", "claude", "gemini", "opencode"];
const active = ["running", "cancelling"];
const expiry = 30000;

function database() {
  const dir = process.env.UWA_STATE_DIR || path.join(os.homedir(), ".uwa", "service");
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (process.platform !== "win32") {
    const stat = fs.lstatSync(dir);
    if (!stat.isDirectory() || stat.uid !== process.getuid() || (stat.mode & 0o077))
      throw Error("Uwa service directory must be private and owned by the current user");
  }
  const file = path.join(dir, "state.sqlite");
  // Create with private permissions before SQLite opens it.
  const fd = fs.openSync(file, fs.constants.O_CREAT | fs.constants.O_WRONLY | (fs.constants.O_NOFOLLOW || 0), 0o600);
  fs.closeSync(fd);
  if (process.platform !== "win32") {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.uid !== process.getuid() || (stat.mode & 0o077))
      throw Error("Uwa service database must be private and owned by the current user");
  }
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS profiles (id TEXT PRIMARY KEY, name TEXT COLLATE NOCASE NOT NULL UNIQUE, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS deleted_profiles (id TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS service_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS task_credentials (digest TEXT PRIMARY KEY, taskId TEXT NOT NULL UNIQUE REFERENCES tasks(id));
    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY, botId TEXT, agent TEXT NOT NULL, origin TEXT NOT NULL,
      root TEXT NOT NULL, target TEXT, sessionId TEXT, providerSession TEXT,
      state TEXT NOT NULL, started INTEGER NOT NULL, updated INTEGER NOT NULL,
      exitCode INTEGER, error TEXT
    );`);
  return db;
}
function withDb(fn) {
  const db = database();
  try {
    db.exec("BEGIN IMMEDIATE");
    const result = fn(db);
    db.exec("COMMIT");
    return result;
  } catch (error) {
    try { db.exec("ROLLBACK"); } catch {}
    throw error;
  } finally { db.close(); }
}
function profile(input) {
  const id = input.id || randomUUID();
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (typeof id !== "string" || !/^[\w-]{1,100}$/.test(id) || !name || /[@\r\n]/.test(name)
    || !engines.includes(input.agent)) throw Error("Invalid Bot id, name or engine");
  const result = { id, name, agent: input.agent, memory: String(input.memory || "") };
  if (input.role !== undefined) result.role = String(input.role).trim();
  for (const field of ["color", "avatar"]) if (Number.isInteger(input[field])) result[field] = input[field];
  return result;
}
const listProfiles = db => db.prepare("SELECT data FROM profiles ORDER BY rowid").all().map(r => JSON.parse(r.data));
function insert(db, bot) {
  db.prepare("INSERT INTO profiles VALUES (?, ?, ?)").run(bot.id, bot.name, JSON.stringify(bot));
}
function getProfile(db, id) {
  const r = db.prepare("SELECT data FROM profiles WHERE id=?").get(id);
  if (!r) throw Error("Bot not found");
  return JSON.parse(r.data);
}
function task(db, id) {
  const r = db.prepare("SELECT * FROM tasks WHERE id=?").get(id);
  if (!r) throw Error("Task not found");
  return r;
}
function expire(db) {
  db.prepare("UPDATE tasks SET state='unknown' WHERE state IN ('running','cancelling') AND updated<?").run(Date.now() - expiry);
}
const digest = value => createHash("sha256").update(value).digest("hex");
function nodeId(db) {
  db.prepare("INSERT OR IGNORE INTO service_meta VALUES ('nodeId',?)").run(randomUUID());
  return db.prepare("SELECT value FROM service_meta WHERE key='nodeId'").get().value;
}
function identity(db, credential) {
  if (typeof credential !== "string" || !/^[a-f0-9]{64}$/.test(credential)) throw Error("Invalid Bot credential");
  const row = db.prepare(`SELECT tasks.id, tasks.botId FROM task_credentials JOIN tasks ON tasks.id=task_credentials.taskId
    WHERE digest=? AND state IN ('running','cancelling') AND updated>=?`).get(digest(credential),Date.now()-expiry);
  if (!row?.botId) throw Error("Invalid or expired Bot credential");
  getProfile(db,row.botId);
  return {botId:row.botId,taskId:row.id,nodeId:nodeId(db)};
}
function discovery(db) {
  const node = nodeId(db);
  return listProfiles(db).map(bot => {
    const running = db.prepare("SELECT state,target FROM tasks WHERE botId=? AND state IN ('running','cancelling','unknown') ORDER BY started DESC").all(bot.id);
    const status = running.some(t=>t.state==="running") ? "running" : running.some(t=>t.state==="cancelling") ? "cancelling" : running.length ? "unknown" : "idle";
    return {id:bot.id,name:bot.name,role:bot.role || "developer",agent:bot.agent,
      capabilities:["chat","structured-events","workspace","cancel-request"],
      nodeId:node,status,targets:[...new Set(running.map(t=>t.target || "local"))]};
  });
}
function service(method, data = {}, context = {}) {
  return withDb(db => {
    expire(db);
    // The owner transport is local OS-user access. Bot requests are scoped to
    // the run credential, never an ID supplied in the command.
    const actor = Object.hasOwn(context,"credential") ? identity(db,context.credential) : null;
    if (actor) {
      if (data.senderId !== undefined && data.senderId !== actor.botId) throw Error("Sender identity mismatch");
      if (method === "bot.whoami") return actor;
      if (method === "bot.discover") return discovery(db);
      if (method === "task.list") return db.prepare("SELECT * FROM tasks WHERE botId=? ORDER BY started DESC,id DESC").all(actor.botId);
      if (method === "task.get") {
        const row = task(db,data.id);
        if (row.botId !== actor.botId) throw Error("Task access denied");
        return row;
      }
      if (method === "session.list") return db.prepare(`SELECT sessionId,botId,agent,root,target,MAX(updated) AS updated,COUNT(*) AS tasks
        FROM tasks WHERE botId=? GROUP BY sessionId,botId,agent,root,target ORDER BY updated DESC`).all(actor.botId);
      throw Error("Bot credential cannot perform owner operation");
    }
    if (data.senderId !== undefined) throw Error("Owner requests cannot claim a Bot identity");
    switch (method) {
      case "bot.whoami": return {kind:"owner",nodeId:nodeId(db)};
      case "bot.discover": return discovery(db);
      case "bot.list": return listProfiles(db);
      case "bot.get": return getProfile(db, data.id);
      case "bot.create": {
        const bot = profile(data);
        if (db.prepare("SELECT id FROM deleted_profiles WHERE id=?").get(bot.id)) throw Error("Bot id was deleted");
        insert(db, bot);
        return bot;
      }
      case "bot.import": {
        if (!Array.isArray(data.profiles)) throw Error("Expected profiles array");
        for (const raw of data.profiles) {
          const bot = profile(raw);
          if (db.prepare("SELECT id FROM profiles WHERE id=? UNION SELECT id FROM deleted_profiles WHERE id=?").get(bot.id, bot.id)) continue;
          const base = bot.name;
          let index = 2;
          while (db.prepare("SELECT id FROM profiles WHERE name=?").get(bot.name)) bot.name = base.slice(0, 90) + " " + index++;
          insert(db, bot);
        }
        return listProfiles(db);
      }
      case "bot.update": {
        getProfile(db, data.id);
        const bot = profile(data);
        db.prepare("UPDATE profiles SET name=?,data=? WHERE id=?").run(bot.name, JSON.stringify(bot), bot.id);
        return bot;
      }
      case "bot.delete": {
        getProfile(db, data.id);
        if (db.prepare("SELECT id FROM tasks WHERE botId=? AND state IN ('running','cancelling','unknown')").get(data.id))
          throw Error("Bot has an active or unconfirmed task");
        db.prepare("DELETE FROM profiles WHERE id=?").run(data.id);
        db.prepare("INSERT INTO deleted_profiles VALUES (?)").run(data.id);
        return true;
      }
      case "task.list": return db.prepare("SELECT * FROM tasks ORDER BY started DESC,id DESC").all();
      case "task.get": return task(db, data.id);
      case "session.list":
        return db.prepare(`SELECT sessionId,botId,agent,root,target, MAX(updated) AS updated, COUNT(*) AS tasks
          FROM tasks GROUP BY sessionId,botId,agent,root,target ORDER BY updated DESC`).all();
      case "task.stop": {
        const row = task(db, data.id);
        if (row.state !== "running" && row.state !== "cancelling") throw Error("Task is not running");
        db.prepare("UPDATE tasks SET state='cancelling' WHERE id=?").run(data.id);
        return task(db, data.id);
      }
      default: throw Error("Unknown service method");
    }
  });
}
function begin(q, credential) {
  if (!engines.includes(q.agent) || typeof q.root !== "string" || !q.root) throw Error("Invalid engine or workspace");
  return withDb(db => {
    expire(db);
    if (q.botId) getProfile(db, q.botId);
    const id = randomUUID(), now = Date.now();
    db.prepare(`INSERT INTO tasks (id,botId,agent,origin,root,target,sessionId,providerSession,state,started,updated)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(id,q.botId || null,q.agent,q.origin || "desktop",q.root,q.target || null,
      q.sessionId || id,q.session || null,"running",now,now);
    if (credential) db.prepare("INSERT INTO task_credentials VALUES (?,?)").run(digest(credential),id);
    return task(db,id);
  });
}
function update(id, fn) {
  return withDb(db => {
    const row = task(db,id);
    if (!active.includes(row.state) && row.state !== "unknown") return row;
    const next = fn(row);
    db.prepare("UPDATE tasks SET state=?,providerSession=?,updated=?,exitCode=?,error=? WHERE id=?")
      .run(next.state,next.providerSession,Date.now(),next.exitCode,next.error,id);
    if (!active.includes(next.state) && next.state !== "unknown") db.prepare("DELETE FROM task_credentials WHERE taskId=?").run(id);
    return task(db,id);
  });
}
function trackedRun(q, emit, runner) {
  const credential = q.botId && !q.target ? randomBytes(32).toString("hex") : null;
  const entry = begin(q, credential);
  let child, timer, cancelled = false, done = false;
  function finish(event) {
    if (done) return;
    if (event.done) {
      done = true;
      clearInterval(timer);
      const final = update(entry.id, row => ({ ...row, state: cancelled && event.error ? (q.target ? "unknown" : "cancelled") : event.error ? "failed" : "completed",
        exitCode: Number.isInteger(event.exitCode) ? event.exitCode : null, error: event.error ? "Agent execution failed; see original session output" : null }));
      event = { ...event, state: final.state };
    } else if (event.session) {
      update(entry.id, row => ({ ...row, providerSession: String(event.session) }));
    }
    emit({ ...event, taskId: entry.id });
  }
  function kill() {
    if (done || cancelled) return;
    cancelled = true;
    update(entry.id, row => ({ ...row, state: "cancelling" }));
    child?.kill();
  }
  try {
    child = runner({ ...q, serviceCredential: credential }, finish);
    if (!done) timer = setInterval(() => {
      const row = update(entry.id, row => ({ ...row, state: row.state === "unknown" ? "running" : row.state }));
      if (row.state === "cancelling") kill();
    }, 500);
  } catch (error) {
    // Defer so existing desktop session maps have registered the handle.
    queueMicrotask(() => finish({ done: true, error: error.message }));
  }
  return { id: entry.id, kill, write: (...args) => child?.write?.(...args), resize: (...args) => child?.resize?.(...args) };
}
module.exports = { service, trackedRun };

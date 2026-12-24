// Local Service API, shared by CLI and both desktop backends.
// No listener or external account is needed; access follows the OS user.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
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
  if (!/^[\w-]{1,100}$/.test(id) || !name || /[@\r\n]/.test(name)
    || !engines.includes(input.agent)) throw Error("Invalid Bot id, name or engine");
  const result = { id, name, agent: input.agent, memory: String(input.memory || "") };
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
function service(method, data = {}) {
  return withDb(db => {
    expire(db);
    switch (method) {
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
function begin(q) {
  if (!engines.includes(q.agent) || typeof q.root !== "string" || !q.root) throw Error("Invalid engine or workspace");
  return withDb(db => {
    expire(db);
    if (q.botId) getProfile(db, q.botId);
    const id = randomUUID(), now = Date.now();
    db.prepare(`INSERT INTO tasks (id,botId,agent,origin,root,target,sessionId,providerSession,state,started,updated)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(id,q.botId || null,q.agent,q.origin || "desktop",q.root,q.target || null,
      q.sessionId || id,q.session || null,"running",now,now);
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
    return task(db,id);
  });
}
function trackedRun(q, emit, runner) {
  const entry = begin(q);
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
    child = runner(q, finish);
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

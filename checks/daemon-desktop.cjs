// Run from Node: xvfb-run -a node checks/daemon-desktop.cjs
// Set UWA_HEADLESS=1 for Electron's Linux headless Ozone platform.
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { spawnSync } = require("node:child_process");
const assert = require("node:assert/strict");
const electron = require("electron");
if (process.platform !== "linux") throw Error("Linux desktop fixture only");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "uwa-daemon-window-"));
const repo = path.join(root, "repo");
fs.mkdirSync(repo);
fs.writeFileSync(
  path.join(root, "opencode"),
  `#!/usr/bin/env node
if(process.argv[2]==="models"){console.log("fixture/model");process.exit(0);}
process.stdin.resume();process.stdin.on("end",()=>{
  console.log(JSON.stringify({type:"text",sessionID:"window-session",part:{text:"daemon-part-one\\n"}}));
  setTimeout(()=>{
    require("node:fs").writeFileSync("daemon-window-result","done");
    console.log(JSON.stringify({type:"text",part:{text:"daemon-part-two\\n"}}));
  },8000);
});
`,
  { mode: 0o755 },
);
const env = {
  ...process.env,
  UWA_DESKTOP_FIXTURE: root,
  UWA_STATE_DIR: path.join(root, "service"),
  PATH: root + path.delimiter + process.env.PATH,
};
function cli(...args) {
  const r = spawnSync(
    process.execPath,
    [path.join(__dirname, "../cli.cjs"), ...args],
    { env, encoding: "utf8", timeout: 10000 },
  );
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return JSON.parse(r.stdout);
}
function window(stage) {
  const flags = [
    "--no-sandbox",
    ...(process.env.UWA_HEADLESS
      ? ["--headless", "--ozone-platform=headless"]
      : []),
  ];
  const r = spawnSync(
    electron,
    [...flags, path.join(__dirname, "daemon-window.cjs")],
    {
      env: { ...env, UWA_DESKTOP_STAGE: stage },
      encoding: "utf8",
      timeout: 30000,
      maxBuffer: 4 * 1024 * 1024,
    },
  );
  assert.equal(r.status, 0, r.stdout + r.stderr);
}
try {
  window("launch");
  const [running] = cli("task", "list");
  assert.equal(running.state, "running");
  const primary=cli("session","primary",running.botId,"--root",repo);
  assert.equal(running.sessionId,primary.id);
  assert.equal(cli("service", "status").active, 1);
  window("reopen");
  const tasks = cli("task", "list");
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].id, running.id);
  assert.equal(cli("session","primary",running.botId,"--root",repo).id,primary.id);
  assert.equal(tasks[0].state, "completed");
  assert.equal(
    cli("task", "events", running.id).events.filter((e) => e.event.done).length,
    1,
  );
  console.log(
    "PASS local daemon survived complete Electron exit, reopened original conversation, replayed missing log once",
  );
} finally {
  try {
    cli("service", "stop");
  } catch (e) {
    console.error(e.message);
  }
  fs.rmSync(root, { recursive: true, force: true });
}

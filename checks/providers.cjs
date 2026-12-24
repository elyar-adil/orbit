#!/usr/bin/env node
// Explicitly opt in: real external agents may consume the owner's model quota.
// No mock engines, no source-repo writes, no automatic merge or push.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");
const { spawnSync, spawn, execFileSync } = require("node:child_process");
const { parseArgs } = require("node:util");
const engines = ["codex", "claude", "opencode", "gemini"];
const cli = path.join(__dirname, "../cli.cjs");
async function main() {
  const { values } = parseArgs({
    options: {
      parent: { type: "string", default: "codex" },
      worker: { type: "string", default: "opencode" },
      "run-real": { type: "boolean" },
      help: { type: "boolean" },
    },
  });
  if (values.help) {
    console.log(
      "node checks/providers.cjs --parent codex --worker opencode [--run-real]",
    );
    return;
  }
  if (
    !engines.includes(values.parent) ||
    !engines.includes(values.worker) ||
    values.parent === values.worker
  )
    throw Error("Choose two distinct supported external agents");
  // Version calls are read-only. Do not attempt authentication or installation.
  const versions = {};
  for (const engine of [values.parent, values.worker]) {
    const r = spawnSync(engine, ["--version"], {
      encoding: "utf8",
      timeout: 10000,
    });
    if (r.status !== 0) throw Error("Missing or unusable agent: " + engine);
    versions[engine] = r.stdout.trim();
  }
  if (!values["run-real"]) {
    console.log(
      JSON.stringify({
        ready: true,
        versions,
        notice:
          "Versions only; login and real acceptance not tested. Pass --run-real to consume provider quota.",
      }),
    );
    return;
  }
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "uwa-real-providers-"));
  const root = path.join(temp, "repo");
  const env = { ...process.env, UWA_STATE_DIR: path.join(temp, "state") };
  delete env.UWA_BOT_TOKEN;
  fs.mkdirSync(root);
  const git = (...args) =>
    execFileSync("git", args, { cwd: root, encoding: "utf8" });
  git("init", "-q");
  fs.writeFileSync(path.join(root, "sum.cjs"), "module.exports=(a,b)=>a-b;\n");
  fs.writeFileSync(
    path.join(root, "test.cjs"),
    "const assert=require('node:assert/strict');assert.equal(require('./sum.cjs')(2,3),5);console.log('PASS');\n",
  );
  fs.writeFileSync(path.join(root, "keep.txt"), "baseline");
  git("add", ".");
  git(
    "-c",
    "user.name=Uwa acceptance",
    "-c",
    "user.email=acceptance@example.invalid",
    "commit",
    "-qm",
    "fixture",
  );
  const base = git("rev-parse", "HEAD").trim();
  fs.writeFileSync(path.join(root, "keep.txt"), "uncommitted user-like change");
  const call = (...args) =>
    JSON.parse(
      execFileSync(process.execPath, [cli, ...args], { env, encoding: "utf8" }),
    );
  const a = call(
    "bot",
    "create",
    "--name",
    "Acceptance A",
    "--engine",
    values.parent,
    "--role",
    "coordinator",
  );
  const b = call(
    "bot",
    "create",
    "--name",
    "Acceptance B",
    "--engine",
    values.worker,
    "--role",
    "developer",
  );
  const command = ["node", "test.cjs"];
  const prompt =
    "Discover Acceptance B via the Uwa CLI. Delegate the task to fix sum.cjs so node test.cjs passes. Do not edit the source checkout yourself or integrate the worker patch. Use the exact owner-approved verification argv and wait for the actual delegation result. Report the actual baseline SHA, diff SHA256, command and exit code in the final reply. No external network or push needed.";
  let output = "",
    stderr = "";
  const child = spawn(
    process.execPath,
    [
      cli,
      "bot",
      "start",
      a.id,
      "--root",
      root,
      "--prompt",
      prompt,
      "--allow-delegation",
      "--verify-json",
      JSON.stringify(command),
    ],
    { env, stdio: ["ignore", "pipe", "pipe"] },
  );
  child.stdout.on("data", (s) => (output += s));
  child.stderr.on("data", (s) => (stderr += s));
  const timer = setTimeout(() => child.kill("SIGTERM"), 10 * 60 * 1000);
  let exit;
  try {
    exit = await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("close", resolve);
    });
  } finally {
    clearTimeout(timer);
  }
  // Keep the fixture and DB for review, even on failure.
  console.error("Acceptance artifacts:", temp);
  assert.equal(exit, 0, stderr + output.slice(-2000));
  const parent = JSON.parse(output);
  const rows = call("delegate", "list");
  assert.equal(rows.length, 1, "A must delegate exactly once");
  const task = call("delegate", "get", rows[0].id);
  assert.equal(task.senderId, a.id);
  assert.equal(task.recipientId, b.id);
  assert.equal(task.state, "completed", task.error);
  assert.equal(task.result.base, base);
  assert.equal(task.result.workerExitCode, 0);
  assert.equal(task.result.checkExitCode, 0);
  assert.deepEqual(task.result.checkArgv, command);
  assert.match(task.result.diff, /sum\.cjs/);
  assert.ok(
    parent.reply.includes(task.result.diffSha256),
    "A did not report actual diff SHA",
  );
  assert.ok(parent.reply.includes(base), "A did not report baseline SHA");
  assert.ok(
    parent.reply.includes("test.cjs"),
    "A did not report actual test command",
  );
  assert.equal(
    fs.readFileSync(path.join(root, "sum.cjs"), "utf8"),
    "module.exports=(a,b)=>a-b;\n",
  );
  assert.equal(
    fs.readFileSync(path.join(root, "keep.txt"), "utf8"),
    "uncommitted user-like change",
  );
  console.log(
    JSON.stringify({
      passed: true,
      versions,
      repositorySha: git("rev-parse", "HEAD").trim(),
      parentId: parent.id,
      delegationId: task.id,
      workerId: task.childTaskId,
      base,
      diffSha256: task.result.diffSha256,
      checkCommand: command,
      checkExitCode: task.result.checkExitCode,
      artifacts: temp,
    }),
  );
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});

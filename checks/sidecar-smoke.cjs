const { spawn } = require("node:child_process");
const { stripVTControlCharacters } = require("node:util");
const { once } = require("node:events");
const readline = require("node:readline");
const path = require("node:path");
const assert = require("node:assert/strict");

async function test() {
  const folder = path.resolve(process.argv[2]);
  const executable = process.platform === "win32" ? "node.exe" : "node";
  const child = spawn(path.join(folder, executable), [path.join(folder, "sidecar.cjs")], {
    stdio: ["pipe", "pipe", "inherit"],
  });
  const lines = readline.createInterface({ input: child.stdout });
  const messages = lines[Symbol.asyncIterator]();
  const timeout = setTimeout(() => child.kill(), 15000);
  const send = (id, method, data) => child.stdin.write(JSON.stringify({ id, method, data }) + "\n");
  try {
    send(1, "request", { op: "info", root: process.cwd() });
    let message = JSON.parse((await messages.next()).value);
    assert.equal(message.id, 1);
    assert.equal(message.error, undefined);
    assert.ok(message.value.root);
    send(2, "open", { key: 1, data: { root: process.cwd(), cols: 80, rows: 24 } });
    let acknowledged = false;
    while (!acknowledged) {
      message = JSON.parse((await messages.next()).value);
      if (message.id === 2) acknowledged = true;
      else assert.notEqual(message.value, null);
    }
    send(3, "input", { key: 1, data: { input: "echo ORBIT_PTY_OK\r" } });
    let output = "";
    while (!stripVTControlCharacters(output).split(/\r?\n/).some(line => line.trim() === "ORBIT_PTY_OK")) {
      message = JSON.parse((await messages.next()).value);
      if (message.key === 1) {
        assert.equal(typeof message.value, "string");
        output += message.value;
      }
    }
    child.stdin.end();
    const [code] = await once(child, "exit");
    assert.equal(code, 0);
    console.log("Orbit backend and terminal passed");
  } finally {
    clearTimeout(timeout);
    child.kill();
  }
}
test().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

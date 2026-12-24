const { spawn } = require("node:child_process");
const { stripVTControlCharacters } = require("node:util");
const { once } = require("node:events");
const readline = require("node:readline");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const { execFileSync } = require("node:child_process");
const assert = require("node:assert/strict");

async function test() {
  const folder = path.resolve(process.argv[2]);
  const executable = process.platform === "win32" ? "node.exe" : "node";
  const temp = fs.mkdtempSync(path.join(os.tmpdir(),"uwa-sidecar-service-"));
  const env = {...process.env,UWA_STATE_DIR:path.join(temp,"state")};
  const child = spawn(path.join(folder, executable), [path.join(folder, "sidecar.cjs")], {
    env,
    stdio: ["pipe", "pipe", "inherit"],
  });
  const lines = readline.createInterface({ input: child.stdout });
  const messages = lines[Symbol.asyncIterator]();
  const timeout = setTimeout(() => child.kill(), 15000);
  const send = (id, method, data) => child.stdin.write(JSON.stringify({ id, method, data }) + "\n");
  try {
    // Actual desktop boot imports even an empty catalog. A fixture with
    // public service-directory permissions must fail explicitly; the same
    // sidecar must succeed as soon as its disposable state is private.
    const boot = {op:"service",method:"bot.import",data:{profiles:[]}};
    if (process.platform !== "win32") {
      fs.mkdirSync(env.UWA_STATE_DIR, {mode:0o755});
      fs.chmodSync(env.UWA_STATE_DIR,0o755);
      send(90,"request",boot);
      const denied=JSON.parse((await messages.next()).value);
      assert.equal(denied.id,90);
      assert.match(denied.error,/Uwa service directory must be private and owned/);
      assert(!fs.existsSync(path.join(env.UWA_STATE_DIR,"state.sqlite")));
      fs.chmodSync(env.UWA_STATE_DIR,0o700);
    }
    send(91,"request",boot);
    const ready=JSON.parse((await messages.next()).value);
    assert.deepEqual(ready,{id:91,value:[]});
    if(process.platform!=="win32")
      assert.equal(fs.statSync(path.join(env.UWA_STATE_DIR,"state.sqlite")).mode&0o777,0o600);
    send(1, "request", { op: "info", root: process.cwd() });
    let message = JSON.parse((await messages.next()).value);
    assert.equal(message.id, 1);
    assert.equal(message.error, undefined);
    assert.ok(message.value.root);
    const bot = JSON.parse(execFileSync(path.join(folder,executable),[path.join(folder,"cli.cjs"),"bot","create","--name","Sidecar","--engine","codex"],{env,encoding:"utf8"}));
    send(4,"request",{op:"service",method:"bot.list"});
    message = JSON.parse((await messages.next()).value);
    assert.equal(message.id,4);
    assert.deepEqual(message.value,[bot]);
    send(2, "open", { key: 1, data: { root: process.cwd(), cols: 80, rows: 24 } });
    let acknowledged = false;
    while (!acknowledged) {
      message = JSON.parse((await messages.next()).value);
      if (message.id === 2) acknowledged = true;
      else assert.notEqual(message.value, null);
    }
    send(3, "input", { key: 1, data: { input: "echo UWA_PTY_OK\r" } });
    let output = "";
    while (!stripVTControlCharacters(output).split(/\r?\n/).some(line => line.trim() === "UWA_PTY_OK")) {
      message = JSON.parse((await messages.next()).value);
      if (message.key === 1) {
        assert.equal(typeof message.value, "string");
        output += message.value;
      }
    }
    child.stdin.end();
    const [code] = await once(child, "exit");
    assert.equal(code, 0);
    console.log("Uwa backend and terminal passed");
  } finally {
    clearTimeout(timeout);
    child.kill();
    fs.rmSync(temp,{recursive:true,force:true});
  }
}
test().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

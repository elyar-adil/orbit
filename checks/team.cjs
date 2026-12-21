// Run with Electron on Linux after npm run build. No provider calls.
const { app } = require("electron");
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path"),
  assert = require("node:assert/strict");
if(process.platform!=="linux")throw Error("Linux test only")
const root = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-e2e-"));
const repo = path.join(root, "repo");
fs.mkdirSync(repo);
const git = (...args) =>
  require("child_process").execFileSync("git", args, { cwd: repo });
git("init", "-q");
git(
  "-c",
  "user.name=Test",
  "-c",
  "user.email=test@example.invalid",
  "commit",
  "--allow-empty",
  "-qm",
  "initial",
);
app.setPath("userData", root);
fs.writeFileSync(
  path.join(root, "codex"),
  `#!/usr/bin/env node
let p=''
process.stdin.setEncoding('utf8').on('data',s=>p+=s).on('end',()=>{
 const text=p.includes('JSON 字符串')?'["实现功能","编写测试"]':p.includes("汇总交付物")?'集成测试汇总':'任务完成'
 if(text==='任务完成')require('fs').writeFileSync('result.txt',process.cwd())
 console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text}}))
})
`,
  { mode: 0o755 },
);
process.env.PATH = root + ":" + process.env.PATH;
const timeout = setTimeout(() => {
  console.error("Timeout");
  app.exit(1);
}, 35000);
app.on("browser-window-created", (_, w) => {
  const c = w.webContents;
  const js = (code) => c.executeJavaScript(code);
  async function wait(code) {
    while (!(await js(code))) await new Promise((r) => setTimeout(r, 100));
  }
  let stage = 0;
  c.on("did-finish-load", async () => {
    try {
      await wait('document.querySelectorAll(".role").length===3');
      if (stage === 0) {
        await js(
          "localStorage.projects=" +
            JSON.stringify(JSON.stringify([{ root: repo }])) +
            ";true",
        );
        stage++;
        c.reload();
        return;
      }
      if (stage === 1) {
        await js(
          "document.querySelector('#brief').value='工作流集成测试';document.querySelector('#dispatch').click()",
        );
        await wait('document.querySelectorAll(".lane textarea").length===2');
        await js('document.querySelector("#board .primary").click()');
        await wait('document.body.innerText.includes("集成测试汇总")');
        const trees = path.join(root, ".orbit-worktrees");
        assert.equal(
          fs
            .readdirSync(trees)
            .filter((id) => fs.existsSync(path.join(trees, id, "result.txt")))
            .length,
          2,
        );
        assert(!fs.existsSync(path.join(repo, "result.txt")));
        stage++;
        c.reload();
        return;
      }
      await js('document.querySelector("#records button").click()');
      await wait('document.body.innerText.includes("集成测试汇总")');
      assert.equal(await js('document.querySelectorAll(".lane").length'), 3);
      clearTimeout(timeout);
      console.log(
        "PASS approval, parallel worktrees, synthesis, durable history",
      );
      app.exit(0);
    } catch (error) {
      console.error(error);
      app.exit(1);
    }
  });
});
require("../main.cjs");

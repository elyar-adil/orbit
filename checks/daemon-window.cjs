// Electron child fixture for the real window-exit/reopen check.
const { app, dialog } = require("electron");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const root = process.env.UWA_DESKTOP_FIXTURE;
const stage = process.env.UWA_DESKTOP_STAGE;
const repo = path.join(root, "repo");
app.setPath("userData", path.join(root, "ui"));
dialog.showOpenDialog = async () => ({ filePaths: [repo], canceled: false });
let lastWindow;
const deadline = setTimeout(() => {
  console.error("window deadline", stage);
  app.exit(1);
}, 25000);
app.on("browser-window-created", (_, window) => {
  lastWindow = window;
  const c = window.webContents;
  const js = (code) => c.executeJavaScript(code);
  const wait = async (code) => {
    const until = Date.now() + 15000;
    while (!(await js(code))) {
      if (Date.now() > until)
        throw Error(
          "UI did not reach " +
            code +
            "\n" +
            (await js("document.body.innerText.slice(-1500)")),
        );
      await new Promise((r) => setTimeout(r, 100));
    }
  };
  c.once("did-finish-load", async () => {
    try {
      if (stage === "launch") {
        await wait("document.body.classList.contains('starting')");
        await js("document.querySelector('#openLocal').click()");
        await wait(
          "document.querySelector('#projectName').title.endsWith('/repo')",
        );
        await js(
          "document.querySelector('#createBot').click();document.querySelector('#fields select').value='opencode';document.querySelector('#modal').requestSubmit()",
        );
        await wait("!!document.querySelector('.primary-thread.selected-thread')");
        await js(
          "document.querySelector('#brief').value='RESUME_DAEMON';document.querySelector('#dispatch').click()",
        );
        await wait("document.body.innerText.includes('daemon-part-one')");
        // The event cursor and group are committed before forcibly closing this GUI.
        await new Promise((r) => setTimeout(r, 300));
        assert(!fs.existsSync(path.join(repo, "daemon-window-result")));
        // A real renderer reload must reattach without duplicate IDs or message replay.
        const reloaded=new Promise(resolve=>c.once("did-finish-load",resolve));
        c.reload();
        await reloaded;
        await wait("document.body.innerText.includes('daemon-part-one')");
        assert.equal((await js("document.querySelector('.log').innerText")).split("daemon-part-one").length-1,1);
        assert(!fs.existsSync(path.join(repo,"daemon-window-result")));
      } else {
        await wait("document.body.innerText.includes('daemon-part-two')");
        const text = await js("document.querySelector('.log').innerText");
        assert.equal(text.split("daemon-part-one").length - 1, 1);
        assert.equal(text.split("daemon-part-two").length - 1, 1);
        assert.equal(text.split("RESUME_DAEMON").length - 1, 1);
        assert.equal(
          fs.readFileSync(path.join(repo, "daemon-window-result"), "utf8"),
          "done",
        );
      }
      clearTimeout(deadline);
      app.exit(0);
    } catch (error) {
      console.error(error);
      app.exit(1);
    }
  });
});
require("../main.cjs");

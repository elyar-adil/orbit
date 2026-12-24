const { app, BrowserWindow, Menu, dialog, ipcMain } = require("electron");
const path = require("node:path"),
  fs = require("node:fs");
const { pathToFileURL } = require("node:url");
const { launch, request } = require("./backend.cjs");
const entry = path.join(__dirname, "dist", "index.html");
const mac = process.platform === "darwin";
const legacyData = path.join(app.getPath("appData"), "Orbit");
if (fs.existsSync(legacyData)) app.setPath("userData", legacyData);
app.setName("Uwa");
let win;
const sessions = new Map();
function trusted(e) {
  return (
    win &&
    !win.isDestroyed() &&
    e.sender === win.webContents &&
    e.senderFrame === win.webContents.mainFrame &&
    e.senderFrame.url === pathToFileURL(entry).href
  );
}
function handle(name, fn) {
  ipcMain.handle(name, (e, ...args) => {
    if (!trusted(e)) throw Error("Invalid sender");
    return fn(...args);
  });
}
handle("request", request);
handle("desktopInfo", () => ({platform:process.platform,arch:process.arch}));
handle("createProject", async (data) => {
  const selection = await dialog.showOpenDialog(win, {
    title: "选择项目的上级文件夹",
    buttonLabel: "在此创建",
    properties: ["openDirectory", "createDirectory"],
  });
  if (selection.canceled || !selection.filePaths.length) return null;
  return require("./projects.cjs").createProject(selection.filePaths[0], data);
});
handle("workspace", () => {
  const root = path.join(app.getPath("home"), ".uwa", "workspace");
  fs.mkdirSync(root, { recursive: true });
  return root;
});
handle(
  "pick",
  async () =>
    (
      await dialog.showOpenDialog(win, {
        properties: ["openDirectory", "createDirectory"],
      })
    ).filePaths[0],
);
ipcMain.on("open", (e, id, q) => {
  if (!trusted(e) || sessions.has(id)) return;
  const send = (data) => {
    if (!e.sender.isDestroyed()) e.sender.send("output", id, data);
  };
  try {
    if (q.bot) {
      const runner = q.target ? (data, output) => require("./service.cjs").trackedRun(data, output, require("./bots.cjs").runBot) : require("./daemon-client.cjs").open;
      const child = runner(q, (event) => {
        if (sessions.get(id) !== child) return;
        send(event);
        if (event.done) {
          sessions.delete(id);
          send(null);
        }
      });
      sessions.set(id, child);
      return;
    }
    const t = launch(q, send);
    sessions.set(id, t);
    t.onData(send);
    t.onExit(({ exitCode }) => {
      if (sessions.get(id) !== t) return;
      sessions.delete(id);
      send("\r\n[进程退出 " + exitCode + "]");
      send(null);
    });
  } catch (err) {
    send(q.bot ? { done: true, error: err.message } : err.message);
    send(null);
  }
});
ipcMain.on("resume", (e,id,data)=>{
  if(!trusted(e)||sessions.has(id))return;
  const session=require("./daemon-client.cjs").attach(data.id,data.cursor,event=>{
    if(sessions.get(id)!==session)return;
    if(!e.sender.isDestroyed())e.sender.send("output",id,event);
    if(event.done){sessions.delete(id);if(!e.sender.isDestroyed())e.sender.send("output",id,null);}
  });
  sessions.set(id,session);
});
ipcMain.on("input", (e, id, q) => {
  if (!trusted(e)) return;
  const t = sessions.get(id);
  if (q.input !== undefined) t?.write(q.input);
  else if (q.cols > 0 && q.rows > 0) t?.resize(q.cols, q.rows);
});
function stop(id) {
  const t = sessions.get(id);
  if (!t?.trackedTask) sessions.delete(id);
  t?.kill();
}
ipcMain.on("stop", (e, id) => {
  if (trusted(e)) stop(id);
});
function create() {
  win = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 920,
    minHeight: 600,
    title: "Uwa",
    backgroundColor: "#161718",
    titleBarStyle: "hidden",
    autoHideMenuBar: true,
    ...(mac
      ? { trafficLightPosition: { x: 16, y: 19 }, titleBarOverlay: true }
      : {
          titleBarOverlay: {
            color: "#161718",
            symbolColor: "#c6c8cc",
            height: 52,
          },
        }),
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.webContents.setWindowOpenHandler(({url})=>{
    if(url.startsWith("https://") || url.startsWith("http://"))require("electron").shell.openExternal(url);
    return {action:"deny"};
  });
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.webContents.on("did-start-navigation",(_event,_url,inPlace,isMainFrame)=>{
    if(!isMainFrame || inPlace)return;
    for(const [id,session] of sessions){
      if(session.detach)session.detach();else session.kill();
      sessions.delete(id);
    }
  });
  win.webContents.on("will-prevent-unload", (e) => {
    if (
      dialog.showMessageBoxSync(win, {
        message: "本地后台 Bot 将继续运行。终端及远程运行可能结束，未保存的编辑可能丢失。",
        buttons: ["取消", "退出"],
        cancelId: 0,
      }) === 1
    )
      e.preventDefault();
  });
  win.on("closed", () => {
    for (const [id,session] of sessions) {
      if(session.detach){session.detach();sessions.delete(id);} else stop(id);
    }
    win = null;
  });
  if (app.commandLine.hasSwitch("uwa-smoke-test")) {
    const deadline = setTimeout(() => app.exit(2), 25000);
    win.webContents.once("did-finish-load", async () => {
      try {
        await win.webContents.executeJavaScript(`
          new Promise((resolve) => {
            const t = setInterval(() => {
              if (document.querySelector("#start:not([hidden]), #soloEngine, .role") && window.uwa) {
                clearInterval(t);
                resolve(true);
              }
            }, 100)
          })
        `);
        if (mac) {
          const controls = win.getWindowButtonPosition();
          const safe = await win.webContents.executeJavaScript(`
            (() => {
              const toggle = document.querySelector("#collapse");
              const logo = document.querySelector(".window-chrome .wordmark svg");
              const rect = el => { const r = el.getBoundingClientRect(); return [r.x,r.y,r.width,r.height]; };
              const before = rect(toggle), brand = rect(logo);
              toggle.focus();
              toggle.click();
              const unchanged = document.querySelector("#collapse") === toggle &&
                document.activeElement === toggle &&
                JSON.stringify(rect(toggle)) === JSON.stringify(before) &&
                JSON.stringify(rect(logo)) === JSON.stringify(brand) &&
                toggle.getAttribute("aria-expanded") === "false";
              toggle.click();
              return unchanged && toggle.getAttribute("aria-expanded") === "true" &&
                before[0] >= 92 && before[1] + before[3] / 2 === 26 &&
                brand[0] >= before[0] + 40 && brand[1] + brand[3] / 2 === 26 &&
                getComputedStyle(toggle).webkitAppRegion === "no-drag";
            })()
          `);
          if (!safe || controls?.x !== 16 || controls?.y !== 19)
            throw new Error("Window control layout failed");
        }
        const pty = require("node-pty").spawn("/bin/echo", ["UwaPTY"], {
          cwd: app.getPath("temp"),
        });
        let output = "";
        pty.onData((s) => (output += s));
        pty.onExit(({ exitCode }) => {
          clearTimeout(deadline);
          const ok = exitCode === 0 && output.includes("UwaPTY");
          console.log("Uwa smoke test", ok ? "passed" : "failed");
          app.exit(ok ? 0 : 1);
        });
      } catch (error) {
        console.error(error);
        app.exit(1);
      }
    });
  }
  win.loadFile(entry);
}
function action(label, accelerator, key) {
  return {
    label,
    accelerator,
    click: () => win?.webContents.send("action", key),
  };
}
app.whenReady().then(() => {
  if (mac) {
    try {
      process.env.PATH = require("child_process")
        .execFileSync(
          process.env.SHELL || "/bin/zsh",
          ["-ilc", 'printf "%s" "$PATH"'],
          { encoding: "utf8", timeout: 4000 },
        )
        .trim()
        .split("\n")
        .pop();
    } catch {
      process.env.PATH += ":/opt/homebrew/bin:/usr/local/bin";
    }
  }
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      ...(mac ? [{ role: "appMenu" }] : []),
      {
        label: "项目",
        submenu: [
          action("新建本地仓库…", "CmdOrCtrl+Shift+N", "init"),
          action("克隆仓库…", undefined, "clone"),
          action("打开文件夹…", "CmdOrCtrl+O", "folder"),
          action("SSH 远程连接…", "CmdOrCtrl+Shift+O", "ssh"),
          action("新建会话", "CmdOrCtrl+K", "new"),
          action("打开终端", "CmdOrCtrl+Shift+T", "shell"),
          { role: mac ? "close" : "quit" },
        ],
      },
      { role: "editMenu" },
      {
        label: "视图",
        submenu: [
          { role: "zoomIn" },
          { role: "zoomOut" },
          { role: "resetZoom" },
          { role: "togglefullscreen" },
        ],
      },
      { role: "windowMenu" },
    ]),
  );
  create();
  app.on("activate", () => {
    if (!win) create();
  });
});
app.on("window-all-closed", () => {
  if (!mac) app.quit();
});
const { hosts, saveHost } = require("./ssh.cjs");
handle("hosts", hosts);
handle("saveHost", saveHost);
handle(
  "keyPath",
  async () =>
    (
      await dialog.showOpenDialog(win, {
        title: "选择 SSH 私钥",
        defaultPath: path.join(app.getPath("home"), ".ssh"),
        properties: ["openFile", "showHiddenFiles"],
      })
    ).filePaths[0],
);

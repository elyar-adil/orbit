import { chatTimelines } from "./timeline.js";
import { recordTool, activity } from "./activity.js";
import { contacts, addContact } from "./contacts.js";
import { showChatMenu } from "./chat-menu.js";
import { roomRecipients } from "./room.js";
import {
  preferences,
  shortcut,
  sends,
  editorTheme,
  terminalTheme,
} from "./preferences.js";
import "./desktop-bridge.js";
import { renderReply, richGuide } from "./rich.js";
import { modelControl } from "./model-catalog.js";
import { workspaceKey as key, remoteLabel, revisionChanged } from "./workspace-identity.js";
import "./style.css";
import "./art.js";
import { createIcons, icons } from "lucide";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import ace from "ace-builds/src-noconflict/ace";
import "ace-builds/src-noconflict/theme-tomorrow";
import "ace-builds/src-noconflict/theme-tomorrow_night";
import "ace-builds/src-noconflict/mode-javascript";
import "ace-builds/src-noconflict/mode-typescript";
import "ace-builds/src-noconflict/mode-python";
import "ace-builds/src-noconflict/mode-html";
import "ace-builds/src-noconflict/mode-css";
import "ace-builds/src-noconflict/mode-json";
import "ace-builds/src-noconflict/mode-markdown";
import "ace-builds/src-noconflict/mode-sh";
const $ = (s) => document.querySelector(s),
  el = (tag, parent, txt = "") => {
    let e = document.createElement(tag);
    e.textContent = txt;
    parent.append(e);
    return e;
  };
function icon(name) {
  let i = document.createElement("i");
  i.dataset.lucide = name;
  return i;
}
function paint() {
  createIcons({ icons });
}
function btn(parent, name, text, fn) {
  const b = el("button", parent);
  b.append(icon(name));
  el("u", b, text);
  b.onclick = fn;
  return b;
}
document
  .querySelectorAll("[data-icon]")
  .forEach((b) => b.prepend(icon(b.dataset.icon)));
const home = $("#home"),
  tree = $("#tree"),
  tools = $("#tools"),
  draft = $("#composer textarea"),
  agent = $("#agent");
let projects = JSON.parse(localStorage.projects || "[]"),
  current,
  active,
  view = "files",
  tasks = [],
  timer,
  mention = false,
  revision = 0;
const name = (p) =>
  p.defaultWorkspace ? "默认工作区" : p.root.split(/[\\/]/).pop() || "/";
function notice(e) {
  let t = $("#toast");
  t.textContent = e.message || e;
  t.hidden = false;
  clearTimeout(timer);
  timer = setTimeout(() => (t.hidden = true), 6000);
}
window.onunhandledrejection = (e) => notice(e.reason);
async function api(p, op, extra = {}) {
  return window.uwa.request({ ...p, op, ...extra });
}
function modal(title, fields, run) {
  let d = $("dialog"),
    box = $("#fields"),
    form = $("#modal");
  form.querySelector("h3").textContent = title;
  box.replaceChildren();
  form.querySelector("p").textContent = "";
  for (let [key, label, value] of fields) {
    el("small", box, label);
    const inp = el("input", box);
    inp.name = key;
    inp.value = value || "";
    inp.required = !["port", "memory", "model", "role"].includes(key);
  }
  form.onsubmit = async (e) => {
    e.preventDefault();
    const button = form.querySelector(".primary");
    button.disabled = true;
    try {
      await run(Object.fromEntries(new FormData(form)));
      d.close();
    } catch (e) {
      form.querySelector("p").textContent = e.message;
    } finally {
      button.disabled = false;
    }
  };
  form.querySelector(".primary").textContent = "确定";
  if (!d.open) d.showModal();
}
$("#cancel").onclick = () => $("dialog").close();
async function sshList(selected = "") {
  const { hosts, path } = await window.uwa.hosts();
  modal(
    "SSH 远程连接",
    [
      ["target", "SSH 别名或 user@host", selected],
      ["port", "覆盖端口（可选）"],
      ["root", "远程项目目录", "~"],
    ],
    connect,
  );
  const box = $("#fields"),
    list = document.createElement("div");
  box.prepend(list);
  const header = el("div", list);
  header.className = "row";
  const label = el("u", header, "~/.ssh/config · " + hosts.length + " 台主机");
  label.title = path;
  el("b", header);
  btn(header, "plus", "添加主机", newHost).type = "button";
  btn(header, "refresh-cw", "", () => sshList()).type = "button";
  const rows = el("div", list);
  rows.className = "hosts";
  for (const alias of hosts) {
    const item = btn(rows, "monitor", alias, () => {
      $("#modal").elements.target.value = alias;
      rows
        .querySelectorAll("button")
        .forEach((b) => b.classList.toggle("active", b === item));
    });
    item.type = "button";
    if (selected === alias) item.classList.add("active");
  }
  const verify = btn(
    box,
    "fingerprint",
    "首次连接 · 在终端核对主机指纹",
    () => {
      const { target, port } = Object.fromEntries(new FormData($("#modal")));
      if (!target) return ($("#modal p").textContent = "请先选择主机");
      $("dialog").close();
      launch(null, null, null, { target, port });
    },
  );
  verify.type = "button";
  $("#modal .primary").textContent = "连接";
  paint();
}
function newHost() {
  modal(
    "添加 SSH 主机",
    [
      ["alias", "主机别名"],
      ["hostname", "HostName · 域名或 IP"],
      ["user", "User · 用户名（可选）"],
      ["port", "Port · 端口（可选）"],
      ["identity", "IdentityFile · 私钥路径（可选）"],
    ],
    async (data) => {
      const alias = await window.uwa.saveHost(data);
      setTimeout(() => sshList(alias), 0);
    },
  );
  const form = $("#modal");
  form.elements.user.required = form.elements.identity.required = false;
  btn($("#fields"), "key-round", "选择密钥文件", async () => {
    const file = await window.uwa.keyPath();
    if (file) form.elements.identity.value = file;
  }).type = "button";
  $("#modal .primary").textContent = "保存到 SSH 配置";
  paint();
}
$("#ssh").onclick = () => sshList();
async function pick() {
  const root = await window.uwa.pick();
  if (root) await connect({ root });
}
$("#openLocal").onclick = pick;
$("#project-menu")
  .querySelector(".project-actions")
  .addEventListener("click", () => {
    $("#project-menu").open = false;
  });
document.addEventListener("pointerdown", (e) => {
  if (!e.target.closest("#project-menu")) $("#project-menu").open = false;
});
function prepareProject(clone) {
  const fields = clone
    ? [["remote", "仓库地址（HTTPS 或 SSH，使用已有凭据）"]]
    : [];
  fields.push(["name", "新目录名称"]);
  modal(clone ? "克隆仓库" : "新建本地仓库", fields, async (data) => {
    const busy = $("#modal .primary");
    busy.textContent = clone ? "正在克隆…" : "正在创建…";
    try {
      const root = await window.uwa.createProject(data);
      if (root) await connect({ root });
    } finally {
      busy.textContent = "选择上级目录";
    }
  });
  $("#modal .primary").textContent = "选择上级目录";
  if (clone) {
    const f = $("#modal").elements;
    f.remote.oninput = () => {
      if (!f.namedItem("name").dataset.edited)
        f.namedItem("name").value = f.remote.value
          .trim()
          .split(/[/:]/)
          .pop()
          .replace(/\.git$/, "");
    };
    f.namedItem("name").oninput = () =>
      (f.namedItem("name").dataset.edited = "yes");
  }
}
$("#clone").onclick = () => prepareProject(true);
$("#init").onclick = () => prepareProject(false);
document
  .querySelectorAll("[data-action]")
  .forEach((b) => (b.onclick = () => $("#" + b.dataset.action).click()));
$("#scratch").onclick = () => launch();
function welcome() {
  document.body.classList.add("starting");
  $("#sky").append($("canvas"));
  $("#start").hidden = false;
  $("#location").textContent = "Uwa";
  const list = $("#recent");
  list.replaceChildren();
  if (projects.length) small(list, "最近项目");
  for (const p of projects.slice(0, 4))
    btn(
      list,
      p.target ? "monitor" : "folder",
      remoteLabel(p) + " · " + p.root,
      () => connect(p),
    );
  sidebar();
}

window.uwa.onAction((action) => {
  if (action === "clone" || action === "init")
    prepareProject(action === "clone");
  else if (action === "folder") pick();
  else if (action === "ssh") sshList();
  else if (action === "shell") launch();
  else if (action === "new") $("#new").click();
});

let connecting = 0;
async function connect(config) {
  const seq = ++connecting;
  let info;
  try {
    info = await api(config, "info");
  } catch (err) {
    if (seq !== connecting) return;
    throw err;
  }
  if (seq !== connecting) return;
  const observed = { ...config, ...info };
  let p = projects.find((p) => key(p) === key(observed));
  if (revisionChanged(p?.binding || config.binding, info.binding)) {
    const before = p?.binding || config.binding;
    if (!confirm(
      "远程 Git 基线已变化。确认重新绑定项目？\n" +
      (before.branch || "detached") + " · " + (before.base.slice(0, 12) || "无提交") +
      " → " + (info.binding.branch || "detached") + " · " + (info.binding.base.slice(0, 12) || "无提交") +
      ((before.repoRoot !== info.binding.repoRoot) ? "\nGit 工作树：" + (before.repoRoot || "无") + " → " + (info.binding.repoRoot || "无") : "") +
      "\n已打开的编辑器和旧会话保留原基线，必要时请新开。"
    )) return;
  }
  if (!p) {
    p = { ...config };
    projects.unshift(p);
  }
  // An explicitly reopened alias may point to the same node and root; update
  // its route without combining sessions from another node or legacy entry.
  Object.assign(p, observed);
  if (config.defaultWorkspace) p.defaultWorkspace = true;
  projects = [p, ...projects.filter((x) => x !== p)];
  localStorage.projects = JSON.stringify(projects);
  show(p);
  panel();
  return p;
}
function sidebar() {
  const list = $("#projects");
  $("#openTabs").replaceChildren();
  list.replaceChildren();
  $("#defaultWorkspace").hidden = projects.some((p) => p.defaultWorkspace);
  for (let p of projects) {
    let b = btn(list, p.target ? "monitor" : "folder", name(p), () =>
      connect(p),
    );
    b.title = remoteLabel(p) + " · " + p.root;
    const title = b.querySelector("u");
    const subtitle = small(title, remoteLabel(p) + " · " + p.root);
    subtitle.className = "directoryLabel";
    if (p === current) b.className = "selected";
    el("b", b);
    let remove = el("small", b, "×");
    remove.title = "移除项目";
    remove.onclick = (e) => {
      e.stopPropagation();
      if (tasks.some((t) => t.p === p))
        return notice("请先关闭此项目下的会话和文件");
      if (p === current) return notice("请先切换到其他项目");
      projects = projects.filter((x) => x !== p);
      localStorage.projects = JSON.stringify(projects);
      sidebar();
    };
  }
  if (current) drawTabs(current);
  paint();
}
function show(p, t) {
  if (!p) return;
  document.body.classList.remove("starting");
  if ($("#sky canvas")) $(".welcome").prepend($("#sky canvas"));
  if (p !== current) {
    if (current) currentDraft.set(current, draft.value);
    draft.value = currentDraft.get(p) || "";
    agent.replaceChildren();
    for (let a of ["codex", "claude", "gemini", "opencode"]) {
      let opt = el(
        "option",
        agent,
        {
          codex: "Codex",
          claude: "Claude Code",
          gemini: "Gemini",
          opencode: "OpenCode",
        }[a] + (p.agents.includes(a) ? "" : " · 未检测到"),
      );
      opt.value = a;
    }
    agent.value = localStorage.agent || p.agents[0] || "codex";
  }
  $("#forward").hidden = !p.target;
  current = p;
  active = t;
  mention = false;
  for (let s of $("#panes").children) s.hidden = s !== (t?.node || $("#team"));
  $("#chatTools").replaceChildren();
  const tabs = $("#openTabs");
  if (t) $("#panes").before(tabs);
  else $("#chatTools").before(tabs);
  if (!t) teamView(p);
  else records(p);
  $("#projectName").textContent = name(p);
  $("#location").textContent = p.target
    ? "SSH · " + remoteLabel(p) + " / " + name(p)
    : name(p);
  $("#location").title = $("#projectName").title =
    remoteLabel(p) + " · " + p.root;
  if (t) $("#title").textContent = t.label.slice(0, 25);
  $("#connection").textContent = p.target ? "SSH · " + remoteLabel(p) : "本地工作区";
  $("#connection").title = p.binding
    ? "节点 " + p.binding.nodeId + " · " + p.binding.root
    : p.target ? "历史 SSH 模式：仅校验 SSH 主机密钥，未固定 Uwa 节点或 Git 基线" : "";
  $("#branch").title = p.binding ? "固定基线：" + (p.binding.base || "无提交") : "";
  $("#branch").replaceChildren(icon("git-branch"), p.branch || "无分支");
  $("#context").replaceChildren(
    icon(p.target ? "monitor" : "folder"),
    p.target ? remoteLabel(p) : name(p),
    ...(p.branch ? [" · ", icon("git-branch"), p.branch] : []),
  );
  sidebar();
  t?.focus?.();
  if (innerWidth < 681) document.body.classList.add("leftOff");
  if (innerWidth < 981) document.body.classList.add("rightOff");
}
const currentDraft = new Map();
agent.onchange = () => (localStorage.agent = agent.value);
document.addEventListener("click", (e) => {
  for (const menu of document.querySelectorAll(".model-picker[open]")) {
    if (!menu.contains(e.target)) menu.open = false;
  }
  if (!e.target.closest("#newMenu summary")) $("#newMenu").open = false;
});
$("#createBot").onclick = async () => {
  const list = profiles();
  const names = [
    "Milo",
    "Luna",
    "Koda",
    "Pico",
    "Nori",
    "Finn",
    "Yuki",
    "Remy",
    "Rio",
  ];
  let index = list.length;
  const defaultName = () =>
    names[index % 9] + (index >= 9 ? Math.floor(index / 9) + 1 : "");
  while (list.some((b) => b.name === defaultName())) index++;
  let avatar = index % 9;
  modal(
    "新建 Bot",
    [
      ["name", "名称", defaultName()],
      ["memory", "工作偏好（可选）"],
      ["role", "角色（可选）"],
    ],
    async ({ name, memory, engine, role }) => {
      name = name.trim();
      if (
        !name ||
        /[@\n]/.test(name) ||
        list.some((b) => b.name === name) ||
        [...Object.values(engines), ...Object.values(legacyNames)].some(
          (n) => n.toLowerCase() === name.toLowerCase(),
        )
      )
        throw Error("请输入未使用的 Bot 名称");
      await ensureWorkspace();
      if (engine === "auto") engine = current.agents[0] || "codex";
      const profile = {
        id: uid(),
        agent: engine,
        name,
        memory,
        role,
        avatar,
        color: list.length % teamPortraits.length,
      };
      await serviceRequest("bot.create", profile);
      await syncProfiles();
      localStorage["preferred:" + key(current)] = engine;
      newConversation("solo", { profile });
    },
  );
  $("#fields").prepend(avatarPicker($("#fields"), avatar, (i) => (avatar = i)));
  small($("#fields"), "引擎");
  choice(
    $("#fields"),
    current
      ? Object.entries(engines)
      : [["auto", "自动选择已安装的引擎"], ...Object.entries(engines)],
    current
      ? current.agents.includes(preferred(current))
        ? preferred(current)
        : current.agents[0] || "codex"
      : "auto",
    () => {},
  ).name = "engine";
};
$("#collapse").onclick = $("#expand").onclick = () =>
  document.body.classList.toggle("leftOff");
$("#side").onclick = () => document.body.classList.toggle("rightOff");
preferences(() => tasks);
function task(label, symbol) {
  let node = el("section", $("#panes")),
    bar = el("div", node);
  bar.className = "row bar";
  el("u", bar, label);
  el("b", bar);
  let surface = el("div", node);
  surface.className = "surface";
  let t = { node, bar, label, icon: symbol, p: current, surface };
  tasks.push(t);
  t.close = () => {
    if(t.memoryBusy)return notice("正在保存记忆，请稍候");
    if (
      (t.dirty || t.memoryDirty || t.running) &&
      !confirm(t.dirty || t.memoryDirty ? "放弃未保存的修改？" : "结束正在运行的进程？")
    )
      return;
    t.dispose?.();
    node.remove();
    tasks = tasks.filter((x) => x !== t);
    if (active !== t) return sidebar();
    const next = tasks.findLast((x) => x.p === t.p) || tabsFor(t.p).at(-1);
    if (next) activateTab(t.p, next);
    else emptyChat();
  };
  btn(bar, "x", "关闭", t.close);
  show(current, t);
  return t;
}
async function launch(cli, prompt, forward, verify) {
  if (!current) await ensureWorkspace();
  if (!current) return;
  if (cli && !current.agents.includes(cli))
    return notice("请在目标机器安装并登录 " + cli + "，然后重新打开项目");
  let t = task(
    verify
      ? "SSH · " + verify.target
      : forward
        ? forward.local + " → " + forward.remote
        : prompt ||
          cli ||
          "终端 " + (1 + tasks.filter((t) => t.icon === "terminal").length),
    cli ? "bot" : "terminal",
  );
  t.surface.classList.add("terminal");
  let term = new Terminal({
      fontSize: +localStorage.size || 14,
      cursorBlink: true,
      theme: terminalTheme(),
      scrollback: 8000,
    }),
    fit = new FitAddon();
  t.theme = () => {
    const theme = terminalTheme();
    t.surface.style.setProperty("--terminal-bg", theme.background);
    term.options.theme = theme;
  };
  term.loadAddon(fit);
  t.theme();
  term.open(t.surface);
  fit.fit();
  t.running = true;
  const channel = window.uwa.open(
    {
      ...t.p,
      ...verify,
      ...(verify ? {binding: undefined} : {}),
      verify: !!verify,
      agent: cli,
      prompt,
      forward,
      cols: term.cols,
      rows: term.rows,
    },
    (data) => {
      if (data === null) {
        t.running = false;
        term.write("\r\n[连接已关闭]");
      } else term.write(data);
    },
  );
  term.onData((input) => window.uwa.send(channel, { input }));
  term.onResize((size) => window.uwa.send(channel, size));
  let observer = new ResizeObserver(() => {
    if (!t.node.hidden) fit.fit();
  });
  observer.observe(t.surface);
  t.resize = (n) => {
    term.options.fontSize = n;
    fit.fit();
  };
  t.dispose = () => {
    observer.disconnect();
    window.uwa.close(channel);
    term.dispose();
  };
  t.focus = () => term.focus();
  t.focus();
  if (cli) draft.value = "";
}
$("#forward").onclick = () =>
  modal(
    "SSH 端口转发",
    [
      ["local", "本机端口", "3000"],
      ["remote", "远端回环地址端口", "3000"],
    ],
    (data) => {
      if (
        !Object.values(data).every(
          (n) => /^[1-9]\d{0,4}$/.test(n) && +n <= 65535,
        )
      )
        throw Error("请输入有效端口");
      launch(null, null, data);
    },
  );
$("#shell").onclick = () => launch();
$("#composer").onsubmit = (e) => {
  e.preventDefault();
  launch(agent.value, draft.value.trim());
};
draft.onkeydown = (e) => {
  if (sends(e)) {
    e.preventDefault();
    $("#composer").requestSubmit();
  }
};
$("#attach").onclick = () => {
  mention = true;
  document.body.classList.remove("rightOff");
  panel("files");
  notice("选择一个文件加入任务");
};
draft.oninput = () => {
  if (draft.value.endsWith("@")) $("#attach").click();
};
document.querySelectorAll("#quick button").forEach(
  (b, i) =>
    (b.onclick = () => {
      draft.value = [
        "请解释当前代码库的结构、入口和主要模块。",
        "请审查当前 Git 更改，列出潜在问题和修复建议。",
        "请为以下功能编写并运行测试：",
      ][i];
      draft.focus();
    }),
);
async function openFile(path, line) {
  let p = current;
  if (mention === "team") {
    $("#brief").value += " @" + path + " ";
    mention = false;
    $("#brief").focus();
    return;
  }
  if (mention) {
    draft.value = draft.value.replace(/@$/, "") + "@" + path + " ";
    mention = false;
    draft.focus();
    return;
  }
  let t = tasks.find((t) => t.p === p && t.path === path);
  if (!t) {
    const opened = { ...p };
    let file = await api(opened, "read", { path });
    if (current !== p) return;
    t = task(path.split("/").pop(), "file-code");
    t.path = path;
    let ed = (t.ed = ace.edit(t.surface));
    let mode = {
      js: "javascript",
      ts: "typescript",
      py: "python",
      md: "markdown",
      json: "json",
      css: "css",
      html: "html",
      sh: "sh",
    }[path.split(".").pop()];
    t.theme = () => ed.setTheme(editorTheme());
    t.theme();
    ed.session.setUseWorker(false);
    if (mode) ed.session.setMode("ace/mode/" + mode);
    ed.setOptions({
      fontSize: +localStorage.size || 14,
      showPrintMargin: false,
    });
    ed.setValue(file.body, -1);
    ed.on("change", () => {
      if (!t.dirty) {
        t.dirty = true;
        sidebar();
      }
    });
    t.focus = () => {
      ed.resize();
      ed.focus();
    };
    t.dispose = () => ed.destroy();
    t.resize = (n) => ed.setFontSize(n);
    t.save = async () => {
      if (t.busy || !t.dirty) return;
      t.busy = true;
      try {
        let body = ed.getValue();
        file.version = await api(opened, "save", {
          body,
          path,
          version: file.version,
        });
        t.dirty = body !== ed.getValue();
        sidebar();
        if (view === "git") panel();
      } finally {
        t.busy = false;
      }
    };
    btn(t.bar, "save", "保存", t.save);
    paint();
  }
  show(p, t);
  if (line) t.ed.gotoLine(line, 0, true);
}
async function directory(p, parent, base = "", depth = 0) {
  for (let [key, folder] of await api(p, "list", { path: base })) {
    let path = base + key,
      child;
    let b = btn(
      parent,
      folder
        ? "folder"
        : /\.(js|ts|html|py)$/.test(key)
          ? "file-code"
          : "file-text",
      key,
      async () => {
        if (!folder) return openFile(path);
        if (child) {
          child.remove();
          child = null;
          b.querySelector("svg").replaceWith(icon("folder"));
          paint();
          return;
        }
        child = document.createElement("div");
        b.after(child);
        b.querySelector("svg").replaceWith(icon("folder-open"));
        paint();
        await directory(p, child, path + "/", depth + 1);
      },
    );
    b.style.paddingLeft = 8 + depth * 13 + "px";
    b.className = folder
      ? "folder"
      : /\.(js|json|ts)$/.test(key)
        ? "code"
        : /\.(md|css|html)$/.test(key)
          ? "web"
          : "";
  }
  paint();
}
async function panel(tab = view) {
  if (!current) return;
  if (tab !== "files") mention = false;
  view = tab;
  let p = current,
    id = ++revision;
  for (let b of document.querySelectorAll("article header button"))
    b.classList.toggle("active", b.id === tab);
  tools.replaceChildren();
  tree.replaceChildren();
  let container = el("div", tree);
  if (tab === "files") {
    el("u", tools, name(p));
    el("b", tools);
    for (let folder of [false, true])
      btn(tools, folder ? "folder-plus" : "file-plus", "", () =>
        modal(
          folder ? "新建目录" : "新建文件",
          [["path", "相对于项目根目录的路径"]],
          async ({ path }) => {
            await api(p, "create", { path, folder });
            if (current !== p) return;
            panel();
            if (!folder) await openFile(path);
          },
        ),
      ).title = folder ? "新建目录" : "新建文件";
    btn(tools, "refresh-cw", "", () => panel()).title = "刷新";
    paint();
    await directory(p, container);
  } else if (tab === "find") {
    let input = el("input", tools);
    input.placeholder = "全文搜索，回车确认";
    input.focus();
    input.onkeydown = async (e) => {
      if (e.key !== "Enter" || !input.value) return;
      container.textContent = "搜索中…";
      let hits = await api(p, "search", { query: input.value });
      container.textContent = hits.length + " 条结果（最多 100）";
      for (let [path, line, text] of hits)
        btn(container, "file", path + ":" + line + " " + text, () =>
          openFile(path, line),
        ).title = text;
      paint();
    };
  } else {
    btn(tools, "refresh-cw", "", () => panel());
    btn(tools, "plus", "暂存全部", async () => {
      await api(p, "stage");
      panel();
    });
    btn(tools, "check", "提交", () =>
      modal("提交已暂存的更改", [["message", "提交说明"]], async (q) => {
        const committed = await api(p, "commit", q);
        // Pinned commit returns the new revision from the same SSH operation,
        // never silently advance it using a second connection.
        const info = p.binding ? committed.info : await api(p, "info");
        if (p.target && !p.binding && info.binding)
          throw Error("提交后发现 Uwa 节点身份，请重新连接，勿重复提交");
        Object.assign(p, info);
        localStorage.projects = JSON.stringify(projects);
        if (p === current) {
          if (!active && !selectedGroup) teamView(p);
          panel();
        }
      }),
    );
    btn(tools, "history", "", async () => {
      container.replaceChildren();
      el("pre", container, await api(p, "log"));
    }).title = "提交历史";
    paint();
    if (!p.repository) {
      el("pre", container, "该目录没有 Git 仓库。可通过新建本地仓库创建项目。");
      return;
    }
    if (!p.head)
      el(
        "div",
        container,
        "尚无提交。先添加文件，检查下方列表，暂存并提交后即可创建独立工作树。",
      ).className = "hint";
    let status = await api(p, "status");
    if (revision === id)
      el("pre", container, status.trim() || "没有待提交的更改");
  }
  paint();
}
for (let k of ["files", "find", "git"]) $("#" + k).onclick = () => panel(k);
window.onkeydown = (e) => {
  if (!(e.metaKey || e.ctrlKey) || $("dialog[open]")) return;
  if (e.key === "s" && active?.save) {
    e.preventDefault();
    active.save();
  }
  if (e.key === "w") {
    e.preventDefault();
    $("#openTabs .current button:last-child")?.click();
  }
  if (e.key === "k") {
    e.preventDefault();
    document.body.classList.remove("leftOff");
    $("#new").click();
  }
  if (e.key === "\x60") {
    e.preventDefault();
    launch();
  }
};
window.onbeforeunload = (e) => {
  if (runs.size || tasks.some((t) => t.running || t.dirty || t.memoryDirty || t.memoryBusy)) {
    e.preventDefault();
    e.returnValue = true;
  }
};
paint();
document.body.classList.add(window.uwa.mac ? "mac" : "overlay");
if (window.uwa.mac) $("kbd").textContent = "⌘ K";
async function openWorkspace() {
  await connect({ root: await window.uwa.workspace(), defaultWorkspace: true });
}
$("#defaultWorkspace").onclick = openWorkspace;
async function ensureWorkspace() {
  if (!current) await openWorkspace();
  if (!current) throw Error("无法打开默认工作区");
}
async function boot() {
  await loadGroups();
  try {
    await syncProfiles(true);
    serviceReady = true;
    restoreRuns();
  } catch (error) {
    notice("Service API 暂不可用：" + error.message);
  }
  try {
    if (projects.length) { if (!(await connect(projects[0]))) welcome(); }
    else if (profiles().length || savedRooms().length) await openWorkspace();
    else welcome();
  } catch (e) {
    notice(e);
    welcome();
  }
}

// A project has a reusable team. Each dispatch snapshots the profiles and
// stores independent threads so later roster edits never change past runs.
const runs = new Map(),
  groups = [],
  colors = ["#ac94ff", "#68cfbe", "#eeb074", "#83b7ff", "#e98cb3", "#96d781"];
const brief = $("#brief"),
  board = $("#board"),
  mode = $("#mode"),
  scope = $("#scope");
const bindTimelines = chatTimelines(board);
let db,
  selectedGroup = null,
  focusBot = null,
  roster = [],
  projectKey = "",
  isolated = false;
const now = () => Date.now();
const uid = () => crypto.randomUUID().replaceAll("-", "").slice(0, 12);
const busy = (b) => runs.has(b.id);
const status = (b) => (runs.get(b.id)?.stopping ? "取消中" : busy(b) ? "运行中" : b.state || "待分配");
const projectGroups = (p) =>
  groups.filter((g) => key(g.p) === key(p) && !archived(g));
const engines = {
  codex: "Codex",
  claude: "Claude Code",
  gemini: "Gemini",
  opencode: "OpenCode",
};
function row(parent, cls = "") {
  let r = el("div", parent);
  r.className = "row " + cls;
  return r;
}
function small(parent, s) {
  return el("small", parent, s);
}
function choice(parent, items, value, fn) {
  let s = el("select", parent);
  for (const [k, v] of items) el("option", s, v).value = k;
  s.value = value;
  s.onchange = () => fn(s.value);
  return s;
}
// Stable positions in the 3 × 3 portrait sheet, independent of chat order.
const legacyNames = {
  codex: "Theo",
  claude: "Iris",
  opencode: "Raven",
  gemini: "Nova",
};
const portraits = { codex: 0, claude: 1, gemini: 2, opencode: 3 };
const teamPortraits = [5, 4, 6, 7, 8, 0];
function badge(parent, b, direct = false) {
  parent.style.setProperty("--bot", colors[b.color % colors.length]);
  const a = el("div", parent);
  a.className = "avatar";
  a.setAttribute("aria-hidden", "true");
  const tile =
    b.avatar ?? (direct ? portraits[b.agent] : teamPortraits[b.color]) ?? 0;
  a.classList.toggle("raven", tile === portraits.opencode);
  a.style.backgroundPosition = `${(tile % 3) * 50}% ${Math.floor(tile / 3) * 50}%`;
}
async function loadGroups() {
  db = await new Promise((ok, fail) => {
    const req = indexedDB.open(
      "orbit-team" /* Keep existing chat storage across the rename. */,
      1,
    );
    req.onupgradeneeded = () =>
      req.result.createObjectStore("tasks", { keyPath: "id" });
    req.onsuccess = () => ok(req.result);
    req.onerror = () => fail(req.error);
  });
  const data = await new Promise((ok, fail) => {
    const req = db.transaction("tasks").objectStore("tasks").getAll();
    req.onsuccess = () => ok(req.result);
    req.onerror = () => fail(req.error);
  });
  const people = profiles();
  for (const g of data.sort((a, b) => b.time - a.time)) {
    for (const b of g.bots)
      if (["运行中", "排队中", "取消中"].includes(b.state)) b.state = "状态未知";
    const legacy = g.mode === "solo" && !g.profile;
    if (legacy) {
      const b = g.bots[0];
      if (b.name === engines[b.agent]) b.name = legacyNames[b.agent];
      const id = "legacy-" + b.agent;
      g.profile = {
        id,
        name: b.name,
        agent: b.agent,
        avatar: portraits[b.agent],
        color: b.color,
        memory: "",
      };
      if (!people.some((p) => p.id === id)) {
        people.push(g.profile);
        localStorage["uwa.contacts.profiles"] = JSON.stringify(people);
      }
    }
    groups.push(g);
    if (legacy) saveGroup(g);
  }
}
function saveGroup(g) {
  if (!groups.includes(g)) return;
  const tx = db.transaction("tasks", "readwrite");
  tx.objectStore("tasks").put(g);
  tx.onabort = () => notice("保存失败，请检查本地磁盘空间");
}
const chatTabs = new Map();
const lastTabs = new Map();
const folded = new Set();
let chatTab;
function tabsFor(p) {
  const id = key(p);
  if (!chatTabs.has(id)) chatTabs.set(id, []);
  return chatTabs.get(id);
}
function rememberTab(p) {
  const tabs = tabsFor(p);
  if (!chatTab || !tabs.includes(chatTab)) {
    chatTab = tabs.find((t) => selectedGroup && t.group === selectedGroup) || {
      id: uid(),
    };
    if (!tabs.includes(chatTab)) tabs.push(chatTab);
  }
  lastTabs.set(key(p), chatTab);
  Object.assign(chatTab, {
    group: selectedGroup,
    focus: focusBot,
    mode: mode.value,
    agent: preferred(p),
    roster,
    isolated,
  });
  drawTabs(p);
}
function activateTab(p, t) {
  if (t.node) return show(p, t);
  chatTab = t;
  selectedGroup = t.group;
  focusBot = t.focus;
  mode.value = t.mode;
  roster = t.roster;
  isolated = t.isolated;
  if (!selectedGroup && t.mode === "solo")
    localStorage["preferred:" + key(p)] = t.agent;
  show(p);
}
function draftTitle(t) {
  const text = brief.dataset.context === t.id ? brief.value : drafts.get(t.id);
  return text?.trim().slice(0, 45) || "新会话";
}
function drawTabs(p) {
  const strip = $("#openTabs");
  strip.replaceChildren();
  const chats = tabsFor(p);
  const entries = [...chats, ...tasks.filter((t) => t.p === p)];
  for (const t of entries) {
    const selected = active ? active === t : chatTab === t;
    const wrap = el("div", strip);
    wrap.className = "tabItem" + (selected ? " current" : "");
    const title = t.node
      ? (t.dirty || t.memoryDirty ? "● " : "") + t.label
      : t.group?.title ||
        (t.mode === "solo"
          ? (t.profile?.name || legacyNames[t.agent]) + " · " + draftTitle(t)
          : t.teamName || "新 Bot 群");
    const tab = btn(
      wrap,
      t.icon ||
        ((t.group?.mode || t.mode) === "solo" && "message-circle") ||
        "users",
      title.slice(0, 60),
      () => activateTab(p, t),
    );
    tab.title = t.path || title;
    tab.setAttribute("aria-current", String(selected));
    const close = btn(wrap, "x", "", () => {
      if (t.node) return t.close();
      if (
        !t.group &&
        (brief.dataset.context === t.id ? brief.value : drafts.get(t.id)) &&
        !confirm("放弃这份未发送的草稿？")
      )
        return;
      chats.splice(chats.indexOf(t), 1);
      drafts.delete(t.id);
      if (brief.dataset.context === t.id) brief.value = "";
      if (lastTabs.get(key(p)) === t) lastTabs.delete(key(p));
      if (!selected) records(p);
      if (!selected) {
        drawTabs(p);
        paint();
        return;
      }
      const next = entries[entries.indexOf(t) - 1] || entries[1];
      if (next) activateTab(p, next);
      else emptyChat();
    });
    close.title = "关闭标签";
    close.setAttribute("aria-label", "关闭 " + title.slice(0, 32));
  }
  strip
    .querySelector(".current")
    ?.scrollIntoView({ block: "nearest", inline: "nearest" });
}
function avatarPicker(parent, selected, change) {
  const avatars = row(parent, "portraits");
  for (let i = 0; i < 9; i++) {
    const button = el("button", avatars);
    button.type = "button";
    button.setAttribute("aria-label", "头像 " + (i + 1));
    badge(button, { avatar: i, color: i });
    button.setAttribute("aria-pressed", String(i === selected));
    button.onclick = () => {
      change(i);
      for (const item of avatars.children)
        item.setAttribute("aria-pressed", String(item === button));
    };
  }
  return avatars;
}
function editBot(profile) {
  const existing = tasks.find((t) => t.botId === profile.id);
  if (existing) {
    existing.p = current;
    return show(current, existing);
  }
  const t = task(profile.name + " · 设置", "settings");
  t.botId = profile.id;
  t.surface.classList.add("botSettings");
  const form = el("form", t.surface);
  el("h2", form, "Bot 设置");
  const hint = el(
    "div",
    form,
    "Bot 身份与个人记忆独立于引擎。工作偏好和策略的变更用于之后的任务。",
  );
  hint.className = "hint";
  function dirty() {
    if (!t.dirty) {
      t.dirty = true;
      sidebar();
    }
  }
  let avatar = profile.avatar ?? teamPortraits[profile.color] ?? 0;
  avatarPicker(form, avatar, (value) => {
    avatar = value;
    dirty();
  });
  const field = (label, tag, value) => {
    const wrap = el("label", form, label);
    const input = el(tag, wrap);
    input.value = value || "";
    input.oninput = dirty;
    return input;
  };
  const name = field("名称", "input", profile.name);
  name.required = true;
  const engine = choice(
    el("label", form, "引擎"),
    Object.entries(engines),
    profile.agent,
    dirty,
  );
  engine.name="bot-engine";
  const memory = field("身份 · 工作偏好", "textarea", profile.memory);
  const memoryPolicy = choice(
    el("label",form,"Uwa 结构化记忆策略"),
    [["manual","手动检索（默认）"],["inject","自动附带相关记忆"],["off","关闭 Bot 的记忆访问"]],
    profile.memoryPolicy || "manual",
    dirty
  );
  memoryPolicy.name="memory-policy";
  memoryPolicy.disabled=!!profile.remote;
  small(form,"只控制 Uwa 记录的访问/注入，不读取、不覆盖外部引擎原生记忆。");
  const role = field("角色", "input", profile.role || "");
  memory.rows = 4;
  const delegateLabel = el("label", form, "允许此 Bot 自主委派本地任务（独立 Git 快照，不自动合并）");
  const delegateEnabled = el("input", delegateLabel);
  delegateEnabled.type = "checkbox";
  delegateEnabled.checked = profile.delegateEnabled === true;
  delegateEnabled.onchange = dirty;
  const delegateCheck = field("授权在子任务快照中自动执行的验证命令（JSON 参数数组，例如 [\"npm\",\"test\"]）", "input", profile.delegateCheck ? JSON.stringify(profile.delegateCheck) : "");
  const actions = row(form);
  const remove = btn(actions, "trash-2", "删除 Bot", () => deleteBot(profile));
  remove.type = "button";
  el("b", actions);
  const save = btn(actions, "check", "保存", null);
  save.className = "primary";
  form.onsubmit = (e) => {
    e.preventDefault();
    t.save();
  };
  t.save = async () => {
    if (document.activeElement?.closest(".memoryEditor") && t.saveMemory)
      return t.saveMemory();
    let approvedCheck;
    if(delegateEnabled.checked) {
      try { approvedCheck=JSON.parse(delegateCheck.value); }
      catch { return notice("启用委派需要有效的验证命令 JSON 参数数组"); }
    }
    const next = {
      ...profile,
      name: name.value.trim(),
      agent: engine.value,
      memory: memory.value.trim(),
      memoryPolicy: memoryPolicy.value,
      role: role.value.trim(),
      delegateEnabled: delegateEnabled.checked,
      delegateCheck: approvedCheck,
      avatar,
    };
    const list = profiles();
    if (
      !next.name ||
      next.name.includes("@") ||
      list.some((b) => b.id !== profile.id && b.name === next.name) ||
      [...Object.values(engines), ...Object.values(legacyNames)].some(
        (n) => n.toLowerCase() === next.name.toLowerCase(),
      )
    )
      return notice("请输入未使用的 Bot 名称");
    try {
      await serviceRequest("bot.update", next);
      await syncProfiles();
    } catch (error) {
      return notice(error);
    }
    for (const tabs of chatTabs.values())
      for (const tab of tabs) {
        if (tab.profile?.id !== profile.id || tab.group) continue;
        if (tab.profile.agent !== next.agent) delete tab.model;
        tab.profile = next;
        tab.agent = next.agent;
      }
    if (profile.agent !== next.agent)
      for (const k of Object.keys(localStorage)) {
        if (k.startsWith("model:") && k.endsWith(profile.id))
          localStorage.removeItem(k);
      }
    profile = next;
    t.dirty = false;
    t.label = next.name + " · 设置";
    t.bar.querySelector("u").textContent = t.label;
    show(t.p, t);
    notice("Bot 设置已保存");
  };
  if (!profile.remote) mountBotMemory(t,profile.id);
  else small(form,"远端代理的记忆保存在实际节点，请使用固定节点 ID 的 Uwa CLI 管理。");
  paint();
}
function mountBotMemory(t,botId) {
  const form=el("form",t.surface);
  form.className="memoryEditor";
  el("h2",form,"个人记忆");
  small(form,"用户及此 Bot 可见。项目、任务与会话记忆可通过 CLI 按范围查询，个人记忆不会自动同步到其他节点。");
  const search=el("input",form);
  search.placeholder="搜索标题、记录或来源";
  search.name="memory-search";
  const list=el("div",form);
  list.className="memoryList";
  const summary=small(form,"");
  summary.setAttribute("aria-live","polite");
  const label=(title,tag,name)=>{
    const input=el(tag,el("label",form,title));
    input.name=name;return input;
  };
  const key=label("记忆名称","input","memory-key");
  const body=label("记忆内容","textarea","memory-body");
  const source=label("来源备注（可选）","input","memory-source");
  body.rows=4;
  key.maxLength=128;
  body.maxLength=4096;
  source.maxLength=512;
  key.required=body.required=true;
  let selected=null,seq=0,busy=false;
  function unsaved(){return t.memoryDirty && !confirm("放弃未保存的记忆修改？");}
  const actions=row(form);
  const add=btn(actions,"plus","新记忆",()=>{if(!busy&&!unsaved()) select(null);});
  add.type="button";
  const remove=btn(actions,"trash-2","删除记忆",async()=>{
    if(!selected||busy||!confirm("删除这条个人记忆？")) return;
    setBusy(true);
    try{
      await serviceRequest("memory.delete",{botId,id:selected.id,version:selected.version});
      select(null);
      await refresh();
    }catch(e){notice(e);}
    finally{setBusy(false);}
  });
  remove.type="button";remove.dataset.memoryDelete="";
  el("b",actions);
  const save=btn(actions,"check","保存记忆",null);
  save.type="submit";save.dataset.memorySave="";save.className="primary";
  function setBusy(value){
    busy=t.memoryBusy=value;
    for(const input of [key,body,source])input.disabled=value;
    add.disabled=save.disabled=value;
    remove.disabled=value||!selected;
  }
  function select(item) {
    selected=item;
    key.value=item?.key||"";key.readOnly=!!item;
    body.value=item?.body||"";
    source.value=item?.source||"";
    remove.disabled=busy||!item;
    summary.textContent=item ? "版本 "+item.version+" · "+(item.updatedBy==="owner"?"用户":"Bot")+(item.updatedTaskId?" · 任务 "+item.updatedTaskId:"") : "新记忆";
    t.memoryDirty=false;
    sidebar();
    for(const button of list.querySelectorAll("button"))button.classList.toggle("selected",button.dataset.memoryId===item?.id);
  }
  async function refresh() {
    const id=++seq;
    try {
      const records=await serviceRequest("memory.list",{botId,scope:"personal",query:search.value});
      if(id!==seq)return;
      list.replaceChildren();
      if(!records.length)small(list,"没有找到个人记忆");
      for(const record of records){
        const button=btn(list,"book-open",record.key,()=>{if(!busy&&!unsaved())select(record);});
        button.type="button";button.dataset.memoryId=record.id;
        if(record.id===selected?.id)button.classList.add("selected");
        small(button,record.source||record.body.slice(0,80));
        button.title="版本 "+record.version+" · "+record.updatedBy;
      }
      paint();
    }catch(e){if(id===seq)notice(e);}
  }
  for(const input of [key,body,source])input.oninput=()=>{if(!t.memoryDirty){t.memoryDirty=true;sidebar();}};
  let debounce;
  search.oninput=()=>{clearTimeout(debounce);debounce=setTimeout(()=>void refresh(),150);};
  search.onkeydown=e=>{if(e.key==="Enter"){e.preventDefault();clearTimeout(debounce);void refresh();}};
  t.dispose=()=>{clearTimeout(debounce);seq++;};
  t.saveMemory=async()=>{
    if(busy||!form.reportValidity())return;
    setBusy(true);
    try {
      const result=await serviceRequest("memory.put",{botId,scope:"personal",key:key.value,body:body.value,source:source.value,...(selected?{version:selected.version,recordId:selected.id}:{})});
      select(result);
      await refresh();
      notice(result.deduplicated?"记忆已存在，未重复创建":"个人记忆已保存");
    }catch(e){notice(e);}
    finally{setBusy(false);}
  };
  form.onsubmit=e=>{e.preventDefault();void t.saveMemory();};
  select(null);void refresh();
}
function deleteBot(profile) {
  const id = profile.id;
  const owns = (g) => g?.mode === "solo" && g.profile?.id === id;
  modal("删除 Bot 及其 Uwa 私有记忆？", [], async () => {
    if (
      groups.some((g) =>
        g.bots.some((b) => busy(b) && (owns(g) || b.profileId === id)),
      )
    )
      throw Error("请先停止这个 Bot 的运行任务");
    await serviceRequest("bot.delete", { id });
    await syncProfiles();
    localStorage["uwa.contacts.rooms"] = JSON.stringify(
      savedRooms().filter((r) => r.members.length),
    );
    const removed = (t) => t?.profile?.id === id || owns(t?.group);
    for (const [k, tabs] of chatTabs) {
      if (removed(lastTabs.get(k))) lastTabs.delete(k);
      for (const tab of tabs.filter(removed)) {
        drafts.delete(tab.id);
        tabs.splice(tabs.indexOf(tab), 1);
      }
    }
    if (removed(chatTab) || owns(selectedGroup)) {
      if (!selectedGroup) brief.value = "";
      chatTab = null;
      selectedGroup = null;
      focusBot = null;
      localStorage.removeItem("chat:" + key(current));
    }
    const editor = tasks.find((t) => t.botId === id);
    if (editor) {
      editor.dirty = false;
      editor.close();
    }
    if (active) {
      records(current);
      sidebar();
    } else if (!chatTab) emptyChat();
    else show(current);
  });
  el(
    "div",
    $("#fields"),
    "从所有项目和普通群聊移除「" +
      profile.name +
      "」。未发送的私聊草稿会丢失，已发送的记录仍可在收件箱查看。项目文件与已派发的协作任务不受影响。",
  ).className = "hint";
  $("#modal .primary").textContent = "删除";
}
function botContext(event, profile) {
  event.preventDefault();
  document.querySelector("#botContext")?.remove();
  const menu = el("div", document.body);
  menu.id = "botContext";
  if (typeof menu.showPopover === "function") menu.popover = "auto";
  else menu.hidden = true;
  btn(menu, "settings", "Bot 设置", () => editBot(profile));
  btn(menu, "trash-2", "删除 Bot", () => deleteBot(profile));
  paint();
  const { clientX: x, clientY: y } = event;
  showChatMenu(
    {
      get isConnected() {
        return menu.isConnected;
      },
      getBoundingClientRect: () => ({
        top: y,
        bottom: y,
        left: x,
        right: x + 150,
      }),
    },
    menu,
  );
}
function roomMembers(g) {
  const ids = new Set(profiles().map((p) => p.id));
  return g.bots.filter((b) => !b.profileId || ids.has(b.profileId));
}
function archived(g) {
  return (
    (g.mode === "solo" &&
      g.profile &&
      !profiles().some((b) => b.id === g.profile.id)) ||
    (g.mode === "room" && !roomMembers(g).length)
  );
}
function profiles() {
  return contacts(localStorage, "profiles");
}
function serviceRequest(method, data = {}) {
  return window.uwa.request({ op: "service", method, data });
}
let profileSyncQueue = Promise.resolve();
function syncProfiles(migrate = false) {
  const sync = profileSyncQueue.then(() => syncProfileCatalog(migrate));
  profileSyncQueue = sync.catch(() => {});
  return sync;
}
async function syncProfileCatalog(migrate) {
  // The old catalog remains as a local cache; the shared service is authoritative.
  const old = profiles();
  if (migrate && !localStorage.getItem("uwa.contacts.profiles.backup"))
    localStorage.setItem("uwa.contacts.profiles.backup", JSON.stringify(old));
  const next = migrate
    ? await serviceRequest("bot.import", { profiles: old })
    : await serviceRequest("bot.list");
  const json = JSON.stringify(next);
  if (JSON.stringify(old) === json) return false;
  localStorage["uwa.contacts.profiles"] = json;
  return true;
}
let profileSyncing = false, serviceReady = false;
async function refreshServiceProfiles() {
  if (!serviceReady || profileSyncing || document.hidden) return;
  profileSyncing = true;
  try {
    if (await syncProfiles()) {
      if (current) { records(current); paint(); }
      else if (profiles().length) await openWorkspace();
    }
  } catch (error) { console.error("Service profile sync", error); }
  finally { profileSyncing = false; }
}
setInterval(refreshServiceProfiles, 2500);
window.addEventListener("focus", refreshServiceProfiles);
function eraseThread(p, title, g, t) {
  if (g?.bots.some(busy)) return notice("请先停止运行中的 Bot");
  modal("删除会话？", [], async () => {
    if (g) {
      if (g.bots.some(busy)) throw Error("请先停止运行中的 Bot");
      await new Promise((resolve, reject) => {
        const tx = db.transaction("tasks", "readwrite");
        tx.oncomplete = resolve;
        tx.onabort = () => reject(new Error("删除失败，请重试"));
        tx.objectStore("tasks").delete(g.id);
      });
      const i = groups.indexOf(g);
      if (i >= 0) groups.splice(i, 1);
      if (g.bots.some((b) => b.id === localStorage["chat:" + key(p)]))
        localStorage.removeItem("chat:" + key(p));
    }
    const tabs = tabsFor(p);
    const target = g ? tabs.find((x) => x.group === g) : t;
    const i = tabs.indexOf(target);
    if (i >= 0) tabs.splice(i, 1);
    if (target && lastTabs.get(key(p)) === target) lastTabs.delete(key(p));
    const matches = (id) =>
      id && (id === target?.id || (g && id.startsWith(g.id + ":")));
    for (const id of drafts.keys()) if (matches(id)) drafts.delete(id);
    if (matches(brief.dataset.context)) {
      brief.value = "";
      brief.dataset.context = "";
    }
    if (current !== p) return;
    if ((target && target === chatTab) || (g && selectedGroup === g)) {
      chatTab = null;
      selectedGroup = null;
      focusBot = null;
      if (!active) return emptyChat();
    }
    records(p);
    sidebar();
  });
  el(
    "div",
    $("#fields"),
    "「" +
      title.slice(0, 60) +
      "」的本地消息和草稿将被删除。项目文件和 Git 工作树会保留。",
  ).className = "hint";
  $("#modal .primary").textContent = "删除";
}
function savedRooms() {
  const people = new Map(profiles().map((b) => [b.id, b]));
  return contacts(localStorage, "rooms").map((room) => ({
    ...room,
    members: room.members.map((b) => people.get(b.id)).filter(Boolean),
  }));
}
function records(p) {
  const box = $("#records");
  box.replaceChildren();
  $("#attention").textContent =
    groups.filter((g) => !archived(g) && !g.closed && !g.bots.some(busy))
      .length || "";
  $("#count").textContent = runs.size ? runs.size + " 运行中" : "";
  const contacts = new Map();
  function add(id, name, agent, profile) {
    if (!contacts.has(id))
      contacts.set(id, { id, name, agent, profile, chats: [] });
    return contacts.get(id);
  }
  for (const profile of profiles())
    add(profile.id, profile.name, profile.agent, profile);
  for (const room of savedRooms()) add(room.id, room.name).room = room;
  for (const g of projectGroups(p)) {
    const b = g.bots[0];
    if (g.mode === "solo")
      add(
        g.profile?.id || b.agent,
        g.profile?.name || b.name || legacyNames[b.agent],
        b.agent,
        g.profile,
      ).chats.push(g);
    else
      add(
        g.teamId || g.id,
        g.teamName || g.bots.map((b) => b.name).join(" · "),
      ).chats.push(g);
  }
  for (const t of tabsFor(p))
    if (!t.group && t.teamId) add(t.teamId, t.teamName || "新 Bot 群");
  for (const c of contacts.values()) {
    const id = key(p) + ":" + c.id;
    const head = row(box, "contact");
    const r = el("button", head);
    if (c.agent) {
      const portrait = el("button", head);
      head.prepend(portrait);
      portrait.className = "botAvatar";
      portrait.title = c.name + " · Bot 设置";
      portrait.setAttribute("aria-label", portrait.title);
      portrait.onclick = () => editBot(c.profile);
      head.oncontextmenu = (e) => botContext(e, c.profile);
      r.className = "botName";
      badge(
        portrait,
        {
          agent: c.agent,
          avatar: c.profile?.avatar,
          color: c.profile?.color ?? Object.keys(engines).indexOf(c.agent),
        },
        !c.profile,
      );
    } else {
      const tile = el("div", r);
      tile.className = "groupTile";
      tile.append(icon("users"));
    }
    el("u", r, c.name);
    const start = () => {
      folded.delete(id);
      if (c.agent) {
        localStorage["preferred:" + key(p)] = c.agent;
        newConversation("solo", { profile: c.profile });
      } else {
        if (c.room) return createRoom(c.name, c.room.members, c.id);
        const g = c.chats[0];
        if (!g) return activateTab(p, draftsHere[0]);
        if (g.mode === "room") return createRoom(c.name, g.bots, c.id);
        roster = g.bots.map(({ name, agent, model, color, memory, role }) => ({
          name,
          agent,
          model,
          color,
          memory,
          role,
        }));
        newConversation(g.mode, { teamId: c.id, teamName: c.name });
      }
    };
    const draftsHere = tabsFor(p).filter(
      (t) =>
        !t.group &&
        (t.profile?.id || t.teamId || (t.mode === "solo" ? t.agent : null)) ===
          c.id,
    );
    const hasChats = c.chats.length || draftsHere.length;
    if (hasChats)
      r.append(icon(folded.has(id) ? "chevron-right" : "chevron-down"));
    r.onclick = () => {
      if (!hasChats) return start();
      if (folded.has(id)) folded.delete(id);
      else folded.add(id);
      records(p);
      paint();
    };
    const plus = btn(head, "plus", "", start);
    plus.hidden = !c.agent && !c.room && !c.chats.length;
    plus.title = c.name + " · 新会话";
    plus.setAttribute("aria-label", plus.title);
    if (folded.has(id)) continue;
    function thread(title, selected, open, g, t) {
      const line = row(box, "threadLine");
      const button = el("button", line);
      const remove = btn(line, "trash-2", "", () =>
        eraseThread(p, title, g, t),
      );
      remove.className = "removeThread";
      remove.title = "删除会话";
      remove.setAttribute("aria-label", "删除会话 " + title.slice(0, 40));
      button.className = "thread" + (selected && !active ? " active" : "");
      button.title = title;
      el("u", button, title);
      button.onclick = open;
      return button;
    }
    for (const t of draftsHere)
      thread(draftTitle(t), t === chatTab, () => activateTab(p, t), null, t);
    for (const g of c.chats) {
      const button = thread(
        g.title,
        g === selectedGroup,
        () => openChat(p, g, g.bots[0]),
        g,
      );
      if (g.bots.some(busy)) small(button, g.bots.filter(busy).every(b=>runs.get(b.id)?.stopping) ? "取消中" : "运行中").className = "running";
      else if (g.approval) small(button, "待确认");
      else if (g.bots.some((b) => ["失败", "已中断", "状态未知"].includes(b.state)))
        small(button, "需处理").className = "failed";
    }
  }
}
function preferred(p) {
  const saved = localStorage["preferred:" + key(p)];
  return Object.hasOwn(engines, saved) ? saved : p.agents[0] || "codex";
}
function moveDraft(destination) {
  if (!brief.value) return true;
  if (drafts.get(destination)) {
    notice("对方已有草稿，请从侧栏打开聊天处理");
    return false;
  }
  drafts.set(destination, brief.value);
  brief.value = "";
  return true;
}
function openChat(p, g, b) {
  chatTab = tabsFor(p).find((t) => t.group === g);
  selectedGroup = g;
  focusBot = b.id;
  folded.delete(
    key(p) +
      ":" +
      (g.profile?.id || (g.mode === "solo" ? b.agent : g.teamId || g.id)),
  );
  if (g.mode === "solo") localStorage["preferred:" + key(p)] = b.agent;
  show(p);
  brief.focus();
}
function storeTeam() {
  localStorage["team:" + projectKey] = JSON.stringify(roster);
}
function emptyChat() {
  chatTab = null;
  selectedGroup = null;
  focusBot = null;
  lastTabs.delete(key(current));
  const next = tabsFor(current).at(-1);
  if (next) return activateTab(current, next);
  show(current);
}
function teamView(p, reading = new Map()) {
  hideSuggestions();
  if (projectKey !== key(p)) {
    projectKey = key(p);
    chatTab = lastTabs.get(projectKey);

    const lastChat = localStorage["chat:" + projectKey];
    selectedGroup =
      projectGroups(p).find((g) => g.bots.some((b) => b.id === lastChat)) ||
      null;
    focusBot = selectedGroup ? lastChat : null;
    isolated = !!p.head;
    roster = JSON.parse(localStorage["team:" + projectKey] || "null") || [];
    mode.value = "solo";
    if (chatTab && tabsFor(p).includes(chatTab)) {
      selectedGroup = chatTab.group;
      focusBot = chatTab.focus;
      mode.value = chatTab.mode;
      roster = chatTab.roster;
      isolated = chatTab.isolated;
    }
  }
  const empty = !selectedGroup && !chatTab;
  $("#compose").hidden = empty;
  const modelBar = $("#modelBar");
  modelBar.replaceChildren();
  mode.after(scope);
  scope.removeAttribute("title");
  if (empty) {
    localStorage["chat:" + projectKey] = "";
    if (brief.dataset.context) drafts.set(brief.dataset.context, brief.value);
    brief.value = "";
    brief.dataset.context = "";
    board.replaceChildren();
    bindTimelines(null);
    scope.replaceChildren();
    $("#chatTools").replaceChildren();
    $("#title").textContent = "聊天";
    const area = el("div", board);
    area.className = "soloArea";
    el(
      "h2",
      area,
      profiles().length || projectGroups(p).length
        ? "选择一个会话"
        : "创建你的第一个 Bot",
    );
    btn(area, "plus", "新建 Bot", () => $("#createBot").click());
    records(p);
    drawTabs(p);
    paint();
    return;
  }
  if (chatTab?.profile && !selectedGroup)
    localStorage["preferred:" + projectKey] = chatTab.profile.agent;
  if (selectedGroup && !focusBot) focusBot = selectedGroup.bots[0].id;
  localStorage["chat:" + projectKey] =
    focusBot === "all" ? selectedGroup.bots[0].id : focusBot || "";
  rememberTab(p);
  const draftKey = selectedGroup
    ? selectedGroup.id + ":" + focusBot
    : chatTab.id;
  if (brief.dataset.context !== draftKey) {
    if (brief.dataset.context) drafts.set(brief.dataset.context, brief.value);
    brief.dataset.context = draftKey;
    brief.value = drafts.get(draftKey) || "";
  }
  board.replaceChildren();
  $("#chatTools").replaceChildren();
  scope.replaceChildren();
  records(p);
  mode.hidden = !!selectedGroup || mode.value === "solo";
  mode.options[0].hidden = true;
  $("#title").textContent =
    focusBot === "all"
      ? "全体成员"
      : selectedGroup?.bots.find((b) => b.id === focusBot)?.name ||
        (mode.value === "solo"
          ? chatTab.profile?.name || legacyNames[preferred(p)]
          : "新建 Bot 群");
  $("#dispatch").disabled = false;
  if (selectedGroup && archived(selectedGroup)) {
    $("#compose").hidden = true;
    const lane = el("div", board);
    lane.className = "lane focused";
    small(lane, "已归档 · 只读");
    const log = el("div", lane);
    log.id = "roomLog";
    log.className = "log";
    roomLog(selectedGroup);
    btn($("#chatTools"), "trash-2", "删除会话", () =>
      eraseThread(current, selectedGroup.title, selectedGroup),
    );
  } else if (selectedGroup) renderGroup(selectedGroup);
  else if (mode.value === "solo") renderSolo(p);
  else renderSetup(p);
  if (!$("#compose").hidden && (selectedGroup || mode.value === "solo")) {
    modelBar.append(scope);
    if (selectedGroup) conversationModel(selectedGroup);
  }
  resizeBrief();
  updateDispatch(selectedGroup);
  paint();
  // The model bar and composer change the available height. Position logs
  // only after both are mounted, before the timeline reads their geometry.
  for (const log of board.querySelectorAll(".lane > .log")) {
    log.scrollTop = reading.get(log.id) ?? log.scrollHeight;
  }
  bindTimelines(selectedGroup?.id);
}
function newConversation(next, extra = {}) {
  chatTab = { id: uid(), ...extra };
  folded.delete(
    key(current) +
      ":" +
      (extra.profile?.id || extra.teamId || preferred(current)),
  );
  tabsFor(current).push(chatTab);
  selectedGroup = null;
  focusBot = null;
  mode.value = next;
  show(current);
  brief.focus();
}
function createRoom(name, members, teamId = uid()) {
  const g = {
    id: uid(),
    teamId,
    teamName: name,
    p: { ...current },
    title: "新会话",
    mode: "room",
    time: now(),
    bots: members.map(
      ({ name, agent, color, avatar, memory, model, profileId, id }) => ({
        id: uid(),
        profileId: profileId || id,
        name,
        agent,
        color,
        avatar,
        memory,
        model:
          localStorage["model:" + key(current) + (profileId || id)] ||
          model ||
          "",
        role: "参与群聊，按用户要求完成任务。",
        log: [],
      }),
    ),
  };
  groups.unshift(g);
  saveGroup(g);
  openChat(current, g, g.bots[0]);
}
$("#createGroup").onclick = async () => {
  const available = profiles();
  const selected = [];
  const names = new Set([
    ...savedRooms().map((r) => r.name),
    ...groups.map((g) => g.teamName),
  ]);
  let n = 1;
  while (names.has("工作群 " + n)) n++;
  modal(
    "新建 Bot 群",
    [["name", "群名称", "工作群 " + n]],
    async ({ name }) => {
      if (!name.trim() || names.has(name.trim()))
        throw Error("请填写未使用的群名称");
      if (!selected.length) throw Error("请选择至少一位 Bot");
      await ensureWorkspace();
      if (workflow.value === "room") {
        const room = { id: uid(), name: name.trim(), members: selected };
        addContact(localStorage, "rooms", room);
        return createRoom(room.name, selected, room.id);
      }
      if (selected.length > 6) throw Error("协作模式最多支持 6 个 Bot");
      roster = selected.map((b) => ({
        ...b,
        model: localStorage["model:" + key(current) + b.id] || "",
        role: "根据任务说明独立完成工作。",
      }));
      newConversation(workflow.value, { teamId: uid(), teamName: name.trim() });
    },
  );
  const fields = $("#fields");
  small(fields, "群成员");
  if (!available.length) {
    const add = btn(fields, "plus", "先新建 Bot", () =>
      $("#createBot").click(),
    );
    add.type = "button";
    paint();
    return;
  }
  let workflow;
  const members = el("div", fields);
  members.className = "chosenBots";
  const select = el("select", fields);
  select.setAttribute("aria-label", "添加群成员");
  small(fields, "模式");
  workflow = choice(
    fields,
    [
      ["room", "普通群聊"],
      ["lead", "协调者分工"],
      ["parallel", "并行协作"],
      ["relay", "顺序接力"],
    ],
    "room",
    () => {},
  );
  workflow.setAttribute("aria-label", "群模式");
  function draw() {
    members.replaceChildren();
    select.replaceChildren(new Option("选择 Bot 加入群聊", ""));
    for (const b of available)
      if (!selected.includes(b)) select.add(new Option(b.name, b.id));
    select.disabled = select.options.length === 1;
    for (const b of selected) {
      const item = btn(members, "x", b.name, () => {
        selected.splice(selected.indexOf(b), 1);
        draw();
      });
      item.type = "button";
      badge(item, b);
      item.prepend(item.lastChild);
    }
    paint();
  }
  select.onchange = () => {
    const member = available.find((b) => b.id === select.value);
    if (member && !selected.includes(member)) selected.push(member);
    draw();
  };
  draw();
};
function roomMessages(g) {
  const seen = new Set();
  return g.bots
    .flatMap((b) => b.log.map((m) => ({ ...m, sender: b, source: m })))
    .sort((a, b) => a.time - b.time)
    .filter((m) => {
      if (m.kind !== "user" || !m.turn) return true;
      if (seen.has(m.turn)) return false;
      seen.add(m.turn);
      return true;
    });
}
function roomLog(g) {
  const log = $("#roomLog");
  if (!log) return;
  const bottom = log.scrollHeight - log.clientHeight - log.scrollTop < 55;
  log.replaceChildren();
  const messages = roomMessages(g);
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    if (m.kind !== "user") {
      const author = row(log, "author");
      badge(author, m.sender);
      small(author, m.sender.name);
    }
    if (m.kind === "tool") {
      const items = [m.source];
      while (
        messages[i + 1]?.kind === "tool" &&
        messages[i + 1].sender === m.sender
      )
        items.push(messages[++i].source);
      activity(log, items);
      continue;
    }
    const block = el("div", log);
    block.className = "msg " + m.kind;
    if (m.kind === "reply") {
      renderReply(block, m.body, !busy(m.sender));
    } else block.textContent = m.body;
  }
  for (const b of g.bots.filter(busy)) small(log, b.name + " 正在处理…");
  if (bottom) log.scrollTop = log.scrollHeight;
}
function renderRoom(g) {
  $("#title").textContent = g.teamName;
  const lane = el("div", board);
  lane.className = "lane focused";
  const members = row(lane, "roomMembers");
  for (const b of roomMembers(g)) {
    const item = el("button", members);
    badge(item, b);
    el("u", item, b.name);
    item.title = "@" + b.name;
    item.onclick = () => {
      brief.setRangeText(
        (brief.selectionStart ? " " : "") + "@" + b.name + " ",
        brief.selectionStart,
        brief.selectionEnd,
        "end",
      );
      brief.focus();
      hideSuggestions();
    };
  }
  const log = el("div", lane);
  log.className = "log";
  log.id = "roomLog";
  roomLog(g);
  brief.placeholder =
    "发消息给 " + roomMembers(g)[0].name + "，@ 其他成员或引用文件";
  $("#dispatch").lastChild.textContent = "发送";
}
function sendRoom(g, text) {
  const recipients = roomRecipients(roomMembers(g), text);
  if (g.bots.some(busy)) return notice("请等待当前回复，或先停止");
  if (recipients.some((b) => !current.agents.includes(b.agent)))
    return notice("所选成员的引擎未安装");
  if (
    recipients.length > 1 &&
    !confirm("多个 Bot 将同时操作当前项目，确认发送？")
  )
    return;
  if (!g.bots.some((b) => b.log.length)) g.title = text;
  brief.value = "";
  hideSuggestions();
  const turn = uid();
  const context = roomMessages(g)
    .filter((m) => ["user", "reply"].includes(m.kind))
    .slice(-12)
    .map((m) => (m.kind === "user" ? "用户" : m.sender.name) + "：" + m.body)
    .join("\n")
    .slice(-12000);
  for (const b of recipients) run(g, b, text, "chat", { turn, context });
}
function soloProfile() {
  const engine = $("#soloEngine").value;
  return {
    avatar: chatTab.profile?.avatar,
    name: chatTab.profile?.name || legacyNames[engine],
    agent: engine,
    model: $("#soloModel").value.trim(),
    color: Object.keys(engines).indexOf(engine),
    memory: chatTab.profile?.memory || "",
    role: chatTab.profile?.role || "根据用户要求完成当前项目的开发任务，说明改动和实际验证结果。",
  };
}

function mountModel(parent, p, engine, value, onChange) {
  return modelControl(parent, {
    project: p,
    engine,
    value,
    change: onChange,
    load: (project) => api(project, "opencodeModels"),
  });
}

function conversationModel(g) {
  const members = g.mode === "room" ? roomMembers(g) : g.bots;
  const multiple = g.mode === "room" || focusBot === "all";
  const active = members.find(b => b.id === g.modelTarget) || members[0];
  if (!active) return;
  if (multiple && members.length > 1) {
    const target = choice(scope, members.map(b => [b.id, b.name]), active.id,
      id => {
        g.modelTarget = id;
        draw(members.find(b => b.id === id));
      });
    target.setAttribute("aria-label", "选择要调整模型的成员");
    target.title = "调整该成员的模型，发消息仍使用 @ 指定成员";
  }
  const engine = el("small", scope);
  const slot = el("div", scope);
  function draw(bot) {
    engine.textContent = engines[bot.agent];
    slot.replaceChildren();
    mountModel(slot, { ...g.p, ...bot.work }, bot.agent, bot.model, value => {
      bot.model = value;
      saveGroup(g);
    });
  }
  draw(multiple ? active : members.find(b => b.id === focusBot) || active);
}

function renderSolo(p) {
  const area = el("div", board);
  area.className = "soloArea";
  el("h2", area, "想在 " + name(p) + " 里做什么？");
  const path = el("div", area, (p.target || "本地") + " · " + p.root);
  path.className = "projectPath";
  if (p.repository && !p.head) {
    const firstCommit = btn(area, "git-branch", "准备首次提交", () => {
      document.body.classList.remove("rightOff");
      panel("git");
    });
    firstCommit.className = "first-commit";
  }
  const engineKey = "preferred:" + projectKey;
  const activeEngine = chatTab.profile?.agent || preferred(p);
  const currentTab = chatTab;
  const engine = choice(
    scope,
    Object.entries(engines).map(([k, label]) => [
      k,
      label + (p.agents.includes(k) ? "" : " · 未安装"),
    ]),
    activeEngine,
    (key) => {
      chatTab.profile = null;
      delete chatTab.model;
      localStorage[engineKey] = key;
      teamView(p);
    },
  );
  engine.id = "soloEngine";
  engine.disabled = !!chatTab.profile;
  engine.setAttribute("aria-label", "引擎");
  const modelSlot = el("div", scope);
  const details = el("details", area);
  details.className = "agent-connection";
  el("summary", details, "引擎设置");
  const help = el("div", details);
  help.className = "hint";
  function draw() {
    const key = engine.value;
    const installed = p.agents.includes(key);
    const modelKey = "model:" + projectKey + (chatTab.profile?.id || key);
    modelSlot.replaceChildren();
    const control = mountModel(
      modelSlot,
      p,
      key,
      currentTab.model ?? localStorage[modelKey] ?? "",
      (value) => {
        localStorage[modelKey] = value;
        currentTab.model = value;
      },
    );
    control.id = "soloModel";
    currentTab.model = control.value;
    help.replaceChildren();
    details.open = !installed;
    if (installed) {
      btn(help, "log-in", "在终端登录或检查账号", () => launch(key));
    } else {
      const packages = {
        codex: "@openai/codex",
        claude: "@anthropic-ai/claude-code",
        gemini: "@google/gemini-cli",
        opencode: "opencode-ai",
      };
      help.append(
        "在" + (p.target ? "远程主机" : "本机") + "安装并登录 " + engines[key],
      );
      el("pre", help, "npm install -g " + packages[key]);
    }
    btn(help, "refresh-cw", "重新检测引擎", () => connect(p));
    $("#dispatch").disabled = !installed;
    paint();
  }
  draw();
  brief.placeholder =
    "给 " +
    (chatTab.profile?.name || legacyNames[activeEngine]) +
    " 发消息，@ 引用文件";
  $("#dispatch").lastChild.textContent = "发送";
}
let mentionSeq = 0;
const suggestions = el("div", $("#compose"));
suggestions.id = "suggestions";
suggestions.hidden = true;
function hideSuggestions() {
  mentionSeq++;
  suggestions.hidden = true;
}
// Older desktop WebKit versions do not support field-sizing: content.
function resizeBrief() {
  if (CSS.supports("field-sizing", "content") || !brief.clientWidth) return;
  brief.style.height = "0px";
  brief.style.height = brief.scrollHeight + "px";
}
brief.addEventListener("input", resizeBrief);
window.addEventListener("resize", resizeBrief);
brief.oninput = async () => {
  hideSuggestions();
  const m = brief.value
    .slice(0, brief.selectionStart)
    .match(/(?:^|\s)@([^\s@]*)$/);
  if (!m || !current) return;
  const end = brief.selectionStart,
    seq = mentionSeq;
  const prefix = m[1],
    base = prefix.slice(0, prefix.lastIndexOf("/") + 1);
  if (base.startsWith("/") || base.includes("..") || base.includes("\\"))
    return;
  suggestions.replaceChildren();
  if (selectedGroup?.mode === "room") {
    for (const member of roomMembers(selectedGroup).filter((b) =>
      b.name.toLowerCase().includes(prefix.toLowerCase()),
    )) {
      const button = el("button", suggestions);
      badge(button, member);
      el("u", button, "@" + member.name);
      button.onclick = () => {
        brief.setRangeText(member.name + " ", end - prefix.length, end, "end");
        hideSuggestions();
        brief.focus();
      };
    }
    suggestions.hidden = !suggestions.children.length;
  }
  let list;
  try {
    list = await api(current, "list", { path: base });
  } catch {
    return;
  }
  if (seq !== mentionSeq) return;
  const q = prefix.slice(base.length).toLowerCase();
  for (const [file, isDir] of list
    .filter(([n]) => n.toLowerCase().includes(q))
    .slice(0, 10)) {
    btn(suggestions, isDir ? "folder" : "file", base + file, () => {
      const text = base + file + (isDir ? "/" : " ");
      brief.setRangeText(text, end - prefix.length, end, "end");
      hideSuggestions();
      brief.focus();
      if (isDir) brief.oninput();
    });
  }
  suggestions.hidden = !suggestions.children.length;
  paint();
};
document.addEventListener("pointerdown", (e) => {
  if (!suggestions.contains(e.target) && e.target !== brief) hideSuggestions();
});

function renderSetup(p) {
  const intro = el("div", board);
  intro.className = "intro";
  badge(intro, { color: 0 });
  const desc = el("div", intro);
  el("h2", desc, "组建你的 Bot 团队");
  const info = el(
    "div",
    desc,
    p.agents.length
      ? "已检测到 " +
          p.agents.map((a) => engines[a]).join(" · ") +
          "  /  " +
          (p.target || "本地")
      : "没有检测到 AI CLI，请先在项目所在机器安装并登录。",
  );
  info.className = "hint";
  const groupName = el("input", board);
  groupName.placeholder = "群名称（可选）";
  groupName.value = chatTab.teamName || "";
  groupName.oninput = () => {
    chatTab.teamName = groupName.value.trim();
    records(p);
    drawTabs(p);
    paint();
  };
  const actions = row(board, "caption");
  el("u", actions, "团队成员 · " + roster.length);
  el("b", actions);
  btn(actions, "refresh-cw", "检测引擎", () => connect(p));
  btn(actions, "plus", "添加 Bot", () => {
    if (roster.length >= 6) return notice("每组最多 6 个 Bot");
    roster.push({
      name: "Bot " + (roster.length + 1),
      role: "根据任务说明独立完成工作。",
      agent: p.agents[0] || "codex",
      model: "",
      memory: "",
      color: teamPortraits.findIndex(
        (_, i) => !roster.some((b) => b.color === i),
      ),
    });
    storeTeam();
    teamView(p);
  });
  const savedBots = profiles();
  if (savedBots.length) {
    choice(
      actions,
      [["", "加入已有 Bot"], ...savedBots.map((b) => [b.id, b.name])],
      "",
      (id) => {
        const profile = savedBots.find((b) => b.id === id);
        if (!profile) return;
        if (roster.length >= 6) return notice("每组最多 6 个 Bot");
        if (roster.some((b) => b.name === profile.name))
          return notice("这位 Bot 已加入");
        roster.push({
          name: profile.name,
          agent: profile.agent,
          color: profile.color,
          memory: profile.memory,
          model: localStorage["model:" + key(p) + profile.id] || "",
          role: "根据任务说明独立完成工作。",
        });
        storeTeam();
        teamView(p);
      },
    );
  }
  if (!roster.length) {
    el("div", board, "按任务添加需要的成员，或使用模板后再调整。").className =
      "hint";
    btn(actions, "layout-template", "使用三人模板", () => {
      roster = [
        ["协调者", "拆解任务并汇总结果"],
        ["开发", "实现指定改动"],
        ["测试", "设计测试并记录验证结果"],
      ].map(([name, role], color) => ({
        name,
        role,
        color,
        agent: p.agents[0] || "codex",
        model: "",
        memory: "",
      }));
      storeTeam();
      teamView(p);
    });
    $("#dispatch").disabled = true;
  }
  const deck = el("div", board);
  deck.className = "deck";
  roster.forEach((b, i) => {
    const card = el("div", deck);
    card.className = "role";
    const h = row(card);
    badge(h, b);
    el("u", h, b.name);
    el("b", h);
    btn(h, "settings-2", "", () =>
      modal(
        "Bot 身份与记忆",
        [
          ["name", "显示名称", b.name],
          ["memory", "每次任务附带的项目记忆（可选）", b.memory || ""],
        ],
        (data) => {
          Object.assign(b, data);
          storeTeam();
          teamView(p);
        },
      ),
    ).title = "编辑身份和记忆";
    if (roster.length > 1)
      btn(h, "x", "", () => {
        roster.splice(i, 1);
        storeTeam();
        teamView(p);
      }).title = "移出团队";
    const engine = row(card);
    const drawModel = () => {
      modelSlot.replaceChildren();
      mountModel(modelSlot, p, b.agent, b.model, (value) => {
        b.model = value;
        storeTeam();
      });
    };
    choice(
      engine,
      Object.entries(engines).map(([key, label]) => [
        key,
        label + (p.agents.includes(key) ? "" : " · 未安装"),
      ]),
      b.agent,
      (value) => {
        b.agent = value;
        b.model = "";
        storeTeam();
        drawModel();
      },
    );
    const modelSlot = el("div", engine);
    drawModel();
    const role = el("textarea", card);
    role.rows = 3;
    role.value = b.role;
    role.placeholder = "角色职责与本次分工";
    role.oninput = () => {
      b.role = role.value;
      storeTeam();
    };
    const foot = row(card);
    small(foot, "0" + (i + 1));
    el("b", foot);
    small(
      foot,
      mode.value === "lead"
        ? i
          ? "执行成员"
          : "协调者"
        : mode.value === "relay"
          ? "第 " + (i + 1) + " 步"
          : "独立执行",
    );
    if (i)
      btn(foot, "arrow-left", "", () => {
        [roster[i - 1], roster[i]] = [b, roster[i - 1]];
        storeTeam();
        teamView(p);
      }).title = "调整顺序";
  });
  const hint = el(
    "div",
    board,
    {
      lead: "首位 Bot 先拟定分工，你确认后并行执行，最后由它汇总结果。",
      relay: "按卡片顺序执行，共用当前目录。每一步都能读取上一步的结果。",
      parallel: "所有 Bot 同时收到目标，按各自职责执行。",
    }[mode.value],
  );
  hint.className = "hint";
  if (mode.value !== "relay" && !p.head) {
    el(
      "div",
      board,
      p.repository
        ? "当前仓库未有首次提交。请先提交，或确认后共用当前目录。"
        : "此目录没有 Git 基线。多成员将共用当前目录。",
    ).className = "hint";
  }
  if (mode.value !== "relay" && p.head) {
    const check = el("input", scope);
    check.type = "checkbox";
    check.checked = isolated;
    check.onchange = () => (isolated = check.checked);
    scope.append("独立工作树");
    scope.title = "从 HEAD 创建独立分支，不含未提交文件";
  }
  brief.placeholder = "描述团队目标，使用 @ 引用文件…";
  $("#dispatch").lastChild.textContent =
    mode.value === "lead" ? "生成分工" : "派发任务";
}
mode.onchange = () => teamView(current);
$("#classic").onclick = () => {
  if (!current) return pick();
  for (const s of $("#panes").children) s.hidden = s !== home;
  $("#title").textContent = "AI 命令行";
  draft.focus();
};
$("#ref").onclick = () => {
  if (selectedGroup?.mode === "room") {
    brief.focus();
    brief.setRangeText(
      (brief.selectionStart ? " " : "") + "@",
      brief.selectionStart,
      brief.selectionEnd,
      "end",
    );
    brief.oninput();
    return;
  }
  mention = "team";
  document.body.classList.remove("rightOff");
  panel("files");
};
function live(g) {
  return (
    current &&
    key(current) === key(g.p) &&
    selectedGroup === g &&
    !$("#team").hidden
  );
}
function refresh(g) {
  saveGroup(g);
  if (live(g)) {
    const positions = [...board.querySelectorAll(".log")]
      .filter(log => log.scrollHeight - log.clientHeight - log.scrollTop >= 55)
      .map(log => [log.id, log.scrollTop]);
    teamView(current, new Map(positions));
  } else if (current) {
    records(current);
    paint();
  }
}
function last(b) {
  return b.log.filter((x) => x.kind === "reply").at(-1)?.body || "";
}
function remember(g, b, kind, body) {
  b.log.push({ kind, body, time: now() });
  saveGroup(g);
}
function history(b) {
  return b.log
    .filter((x) => ["reply", "user"].includes(x.kind))
    .slice(-10)
    .map((x) => x.kind + ": " + x.body)
    .join("\n")
    .slice(-14000);
}
function run(g, b, message, taskType = "chat", room, resume = false) {
  if (busy(b)) return Promise.resolve(false);
  if (!resume) {
    g.closed = false;
    g.time = now();
    groups.sort((a, b) => b.time - a.time);
    b.started = now();
    b.retry = { message, taskType };
    delete b.taskId;
    b.eventCursor = 0;
  }
  b.state = "运行中";
  const casual = room || g.mode === "solo";
  const delegateProfile = profiles().find((p) => p.id === g.profile?.id);
  const allowDelegation =
    !g.p.target &&
    g.mode === "solo" &&
    delegateProfile?.delegateEnabled === true;
  const prompt = [
    allowDelegation
      ? "用户允许本地自主委派。使用 uwa bot discover 查找成员，uwa delegate create BOT_ID --body TASK --key UNIQUE --check-json 使用用户已授权的固定参数 " +
        JSON.stringify(delegateProfile.delegateCheck) +
        " 委派，并用 uwa delegate wait ID 等待真实结果，汇报 diff、SHA、验证命令和退出码。子任务仅操作独立 Git 快照，不自动合并或推送。"
      : null,
    casual ? richGuide : null,
    "你的名字是" + b.name + "。",
    casual
      ? "自然回应当前消息。问候和闲聊直接回答，不要调用工具或检查项目。只有用户的请求需要时才操作工作区。"
      : "职责：" + b.role,
    casual && b.role ? "职责：" + b.role : null,
    b.memory ? "工作偏好：" + b.memory : null,
    room?.context ? "近期群聊记录（供参考）：\n" + room.context : null,
    !casual && message !== g.title ? "协作目标：" + g.title : null,
    g.isolate ? "当前工作树只包含基线版本。请勿切换分支、合并或推送。" : null,
    !room && !b.session && b.log.length
      ? "之前的对话（供参考）：\n" + history(b)
      : null,
    "当前用户消息：\n" + message,
  ]
    .filter(Boolean)
    .join("\n\n");
  if (!resume && room)
    b.log.push({ kind: "user", time: now(), body: message, turn: room.turn });
  else if (!resume)
    remember(
      g,
      b,
      "user",
      taskType === "plan"
        ? "根据目标拟定成员分工"
        : taskType === "summary"
          ? "汇总各成员的执行报告"
          : message,
    );
  return new Promise((resolve) => {
    const calls = new Map();
    if (resume)
      for (const entry of b.log.slice(
        b.log.findLastIndex((x) => x.kind === "user") + 1,
      )) {
        if (entry.tool?.id) calls.set(entry.tool.id, entry);
      }
    const token = {};
    runs.set(b.id, token);
    let reply =
        resume && b.log.at(-1)?.kind === "reply" ? b.log.at(-1) : undefined,
      update;
    const finish = (error, stop = false, unknown = false) => {
      if (runs.get(b.id) !== token) return;
      for (const m of calls.values())
        if (m.tool.status === "running")
          m.tool.status = stop ? "stopped" : undefined;
      runs.delete(b.id);
      clearTimeout(update);
      b.state = unknown
        ? "状态未知"
        : stop
          ? "已停止"
          : error
            ? "失败"
            : "已完成";
      b.duration = now() - b.started;
      if (error && !stop) remember(g, b, "error", String(error));
      if (!resume && !error && !stop && !unknown && b.queued) {
        const next = b.queued;
        b.queued = null;
        run(g, b, next).then(resolve);
        return;
      }
      refresh(g);
      resolve(!error && !stop && !unknown);
    };
    token.stop = () => {
      if (token.stopping) return;
      token.stopping = true;
      b.state = "取消中";
      if (token.channel) {
        window.uwa.cancel(token.channel);
        refresh(g);
      } else finish("", true);
    };
    refresh(g);
    const onEvent = (e) => {
      if (runs.get(b.id) !== token) return;
      if (e?.taskId && b.taskId !== e.taskId) {
        b.taskId = e.taskId;
        b.eventCursor = 0;
      }
      if (e?.seq && e.seq <= b.eventCursor) return;
      if (e?.seq) b.eventCursor = e.seq;

      if (!e || e.done)
        return finish(
          e?.error || (!e ? "连接已断开" : ""),
          e?.state === "cancelled",
          !e || e?.state === "unknown",
        );
      if (e.session) b.session = e.session;
      if (e.tokens) b.tokens = (b.tokens || 0) + e.tokens;
      if (e.tool) recordTool(b.log, calls, e.tool);
      if (e.text) {
        if (!reply || b.log.at(-1) !== reply) {
          reply = { kind: "reply", body: "", time: now() };
          b.log.push(reply);
        }
        reply.body += e.text;
      }
      if (e?.taskId) saveGroup(g);
      if (!update)
        update = setTimeout(() => {
          update = null;
          saveGroup(g);
          if (live(g)) g.mode === "room" ? roomLog(g) : renderLog(b);
        }, 130);
    };
    async function start() {
      if (resume) {
        token.channel = window.uwa.resume(
          b.taskId,
          b.eventCursor || 0,
          onEvent,
        );
        return;
      }
      if (g.isolate && !b.work) {
        b.work = await api(g.p, "worktree", { id: b.id });
        saveGroup(g);
        if (!busy(b) || runs.get(b.id) !== token) return;
      }
      const workspace = { ...g.p, ...b.work };
      token.channel = window.uwa.open(
        {
          ...workspace,
          bot: true,
          botId: b.profileId || g.profile?.id,
          sessionId: g.id + ":" + b.id,
          allowDelegation,
          delegationCheck: allowDelegation
            ? delegateProfile.delegateCheck
            : undefined,
          agent: b.agent,
          model: b.model,
          session: b.session,
          prompt,
        },
        onEvent,
      );
    }
    start().catch((e) => finish(e.message));
  });
}
function restoreRuns() {
  if (!window.uwa.resume) return;
  for (const g of groups)
    for (const b of g.bots) {
      if (b.state !== "状态未知" || !b.taskId || busy(b)) continue;
      serviceRequest("task.get", { id: b.taskId })
        .then((task) => {
          if (task.state === "unknown") return;
          run(
            g,
            b,
            b.retry?.message || "",
            b.retry?.taskType || "chat",
            null,
            true,
          );
        })
        .catch((error) => console.error("Restore run", error.message));
    }
}
function handoff(b) {
  return (
    b.name +
    " [" +
    (b.work?.branch || "共享目录") +
    "]\n" +
    last(b).slice(-10000)
  );
}
async function plan(g) {
  const lead = g.bots[0];
  const workers = g.bots.slice(1);
  const ok = await run(
    g,
    lead,
    "仅做规划，不修改文件。为以下每位成员各分配一个不重叠的任务，包含验收标准。只返回 JSON 字符串数组，按成员顺序，每人一个字符串。\n" +
      workers.map((x) => x.name + "：" + x.role).join("\n"),
    "plan",
  );
  if (!ok) return;
  try {
    const text = last(lead),
      items = JSON.parse(
        text.slice(text.indexOf("["), text.lastIndexOf("]") + 1),
      );
    if (
      items.length !== workers.length ||
      items.some((x) => typeof x !== "string" || !x.trim())
    )
      throw Error();
    workers.forEach((x, i) => (x.assignment = items[i]));
  } catch {
    remember(g, lead, "tool", "未能解析分工，请参照回复手动调整。");
    workers.forEach((x) => (x.assignment = x.role));
  }
  g.approval = true;
  refresh(g);
}
async function execute(g, start = 0) {
  g.approval = false;
  if (g.mode === "relay") {
    for (const b of g.bots.slice(start)) b.state = "排队中";
    for (let i = start; i < g.bots.length; i++) {
      const b = g.bots[i];
      if (
        !(await run(
          g,
          b,
          i
            ? "接续上一位成员的工作，完成自己的职责。\n" +
                handoff(g.bots[i - 1])
            : g.title,
          "relay",
        ))
      ) {
        for (const next of g.bots.slice(i + 1)) next.state = "等待接力";
        refresh(g);
        return;
      }
    }
  } else {
    const members = g.mode === "lead" ? g.bots.slice(1) : g.bots;
    const ok = await Promise.all(
      members.map((b) => run(g, b, b.assignment || g.title, "worker")),
    );
    if (g.mode === "lead" && ok.every(Boolean)) await summarize(g);
  }
}
function summarize(g) {
  return run(
    g,
    g.bots[0],
    "仅根据以下成员报告汇总交付物、冲突风险、验证情况及未完成事项，不修改代码。\n" +
      g.bots.slice(1).map(handoff).join("\n\n"),
    "summary",
  );
}
function renderLog(b) {
  const log = document.getElementById("log-" + b.id);
  if (!log) return;
  const bottom = log.scrollHeight - log.clientHeight - log.scrollTop < 55;
  log.replaceChildren();
  if (!b.log.length) small(log, b.role);
  for (let i = 0; i < b.log.length; i++) {
    const m = b.log[i];
    if (m.kind === "tool") {
      const items = [m];
      while (b.log[i + 1]?.kind === "tool") items.push(b.log[++i]);
      activity(log, items);
      continue;
    }
    const block = el("div", log);
    block.className = "msg " + m.kind;
    if (m.kind === "error") block.classList.add("failed");

    if (m.kind === "reply") {
      renderReply(block, m.body, !busy(m.sender || b));
    } else {
      block.append(m.body);
    }
  }
  if (busy(b) && b.log.at(-1)?.kind !== "reply") small(log, "正在处理…");
  if (bottom) log.scrollTop = log.scrollHeight;
}
async function review(g, b) {
  let reviewed = { ...g.p, ...b.work };
  // A Bot may have committed in its isolated tree. Explicit review observes
  // that exact pinned tree's new revision; integration must check it again.
  if (b.work?.binding) {
    const info = await api(reviewed, "info");
    reviewed = { ...reviewed, ...info };
  }
  const diff = await api(reviewed, b.work ? "review" : "status", {
    base: b.work?.base,
  });
  const d = el("dialog", document.body);
  d.id = "review";
  const title = row(d);
  el("u", title, b.work?.branch || "共享目录 · 全部未提交更改");
  el("b", title);
  btn(title, "x", "关闭", () => d.close());
  small(d, "点击差异行，引用到给 " + b.name + " 的反馈中");
  if (b.work && !busy(b)) {
    btn(title, "git-pull-request", "带回原项目", async () => {
      try {
        const params = { id: b.id, base: b.work.base, sourceBinding: reviewed.binding };
        const preview = await api(g.p, "integrate", params);
        const check = el("dialog", document.body);
        check.className = "patch";
        el("h3", check, "带回改动到 " + g.p.root);
        small(check, "仅应用下方补丁，未跟踪文件需先暂存。不会自动提交。");
        el("pre", check, preview.patch);
        const r = row(check);
        btn(r, "x", "取消", () => check.close());
        btn(r, "check", "确认应用", async () => {
          try {
            const result = await api(g.p, "integrate", {
              ...params,
              hash: preview.hash,
            });
            if (!result.applied) throw Error("补丁已变化，请重新审查");
            remember(g, b, "tool", "已应用补丁到 " + g.p.root);
            check.close();
            d.close();
            refresh(g);
            panel("git");
          } catch (err) {
            el("p", check, err.message);
          }
        }).className = "primary";
        check.onclose = () => check.remove();
        paint();
        check.showModal();
      } catch (err) {
        el("p", d, err.message);
      }
    });
  }
  const pre = el("pre", d);
  let file = "",
    hunk = "";
  for (const line of (diff.trimEnd() || "没有可显示的改动").split("\n")) {
    if (line.startsWith("diff --git")) file = line;
    if (line.startsWith("@@")) hunk = line;
    const loc = file + "\n" + hunk;
    const r = el("div", pre, line);
    r.className = line.startsWith("+")
      ? "plus"
      : line.startsWith("-")
        ? "minus"
        : "";
    r.onclick = () => {
      d.close();
      scope.querySelector("select").value = b.id;
      brief.value += "\n请检查这段改动：\n" + loc + "\n" + line + "\n";
      brief.focus();
    };
  }
  d.onclose = () => d.remove();
  paint();
  d.showModal();
}
function swap(g, b) {
  let model = b.model;
  modal("切换引擎并带入上下文", [], ({ engine }) => {
    if (!engine) throw Error("当前工作环境没有检测到可用引擎");
    b.session = null;
    b.agent = engine;
    if (g.mode === "solo") {
      b.name = g.profile?.name || legacyNames[engine];
      b.color = Object.keys(engines).indexOf(engine);
    }
    b.model = model;
    remember(
      g,
      b,
      "tool",
      "已切换到 " + engine + "，下一轮带入近期对话。",
    );
    refresh(g);
  });
  const fields = $("#fields");
  const draw = () => {
    models.replaceChildren();
    mountModel(models, { ...g.p, ...b.work }, select.value, model, (value) => {
      model = value;
    });
  };
  const select = choice(
    fields,
    current.agents.map((a) => [a, engines[a]]),
    current.agents.includes(b.agent) ? b.agent : current.agents[0],
    () => {
      model = "";
      draw();
    },
  );
  if (select.value !== b.agent) model = "";
  select.name = "engine";
  select.required = true;
  const models = el("div", fields);
  draw();
}
function retry(g, b) {
  if (b.retry?.taskType === "plan") return plan(g);
  if (g.mode === "relay" && b.retry?.taskType === "relay")
    return execute(g, g.bots.indexOf(b));
  return run(g, b, b.retry?.message || g.title, b.retry?.taskType);
}
function renderGroup(g) {
  const header = g.mode === "room" ? $("#chatTools") : row(board, "caption");
  const compact = !g.approval && focusBot !== "all";
  if (!compact) {
    const title = el("u", header, g.title);
    title.title = g.title;
    el("b", header);
  }
  const any = g.bots.some(busy);
  if (!any) {
    if (
      g.mode === "lead" &&
      !g.approval &&
      g.bots.slice(1).every((b) => b.state === "已完成")
    )
      btn(header, "combine", "汇总", () => summarize(g));
    if (g.mode !== "room")
      btn(header, "circle-check", g.closed ? "重新打开" : "验收完成", () => {
        g.closed = !g.closed;
        refresh(g);
      }).disabled =
        !!g.approval ||
        g.bots.some(
          (b) => b.state !== "已完成" && (g.mode !== "room" || b.log.length),
        );
    if (g.mode !== "room")
      btn(header, "trash-2", "", () => eraseThread(current, g.title, g)).title =
        "删除会话";
  }
  if (g.mode === "room") return renderRoom(g);
  if (g.approval) {
    const r = row(board, "caption");
    small(r, "确认各成员分工后开始执行");
    el("b", r);
    btn(r, "play", "确认并执行", () => {
      if (g.bots.slice(1).some((b) => !b.assignment?.trim()))
        return notice("每位成员都需要明确的分工");
      focusBot = null;
      execute(g);
    }).className = "primary";
  }
  const lanes = el("div", board);
  lanes.className = "lanes";
  for (const [i, b] of g.bots.entries()) {
    if (!g.approval && focusBot !== "all" && focusBot !== b.id) continue;
    const lane = el("div", lanes);
    lane.className =
      "lane" + (!g.approval && focusBot !== "all" ? " focused" : "");
    const h = row(lane);
    badge(h, b, g.mode === "solo");
    const who = el("div", h);
    who.style.minWidth = "0";
    el("u", who, b.name).style.display = "block";
    small(
      who,
      [b.name === engines[b.agent] ? "" : engines[b.agent], b.model]
        .filter(Boolean)
        .join(" · ") || "默认模型",
    );
    el("b", h);
    const state = small(h, status(b));
    state.className = busy(b) ? "running" : b.state === "失败" ? "failed" : "";
    state.title =
      (b.duration ? Math.round(b.duration / 1000) + " 秒 " : "") +
      (b.tokens ? b.tokens + " 输出 tokens" : "");
    if (compact) {
      const bar = $("#chatTools");

      if (["失败", "取消中", "已停止", "已中断", "状态未知"].includes(status(b))) bar.append(state);
      h.remove();
      for (const action of [...header.children]) {
        if (action.textContent) action.title = action.textContent;
        h.append(action);
      }
      header.remove();
    }
    const log = el("div", lane);
    log.className = "log";
    log.id = "log-" + b.id;
    if (g.approval && i) {
      small(log, "可编辑分工");
      const edit = el("textarea", log);
      edit.rows = 10;
      edit.value = b.assignment;
      edit.oninput = () => {
        b.assignment = edit.value;
        saveGroup(g);
      };
    } else renderLog(b);
    if (b.queued) {
      const q = row(lane, "queue");
      el("u", q, "排队中 · " + b.queued);
      btn(q, "x", "", () => {
        brief.value = b.queued;
        b.queued = null;
        refresh(g);
      });
    }
    const actions = row(lane, "actions");
    if (!busy(b) && !g.approval) {
      if (["失败", "已停止"].includes(b.state))
        btn(actions, "rotate-cw", "重试", () => retry(g, b));
      btn(actions, "repeat-2", "换引擎", () => swap(g, b));
      if (last(b) && g.bots.length > 1)
        btn(actions, "forward", "转交", () => {
          const peers = g.bots.filter((x) => x !== b && !busy(x));
          if (!peers.length) return notice("其他成员正在运行");
          const dest = peers[0];
          openChat(current, g, dest);
          if (brief.value) return notice("请先处理此聊天的草稿");
          brief.value = "请接手以下工作：\n" + handoff(b);
          brief.focus();
        });
    }
    btn(actions, "git-compare", "差异", () => review(g, b));
    if (b.work)
      btn(actions, "folder-open", "工作树", () =>
        connect({ ...g.p, ...b.work }),
      ).title = b.work.root;
    if (compact) {
      for (const action of [...actions.children]) {
        action.title =
          action.textContent + (action.title ? " · " + action.title : "");
        h.append(action);
      }
      actions.remove();
      const bar = $("#chatTools");
      const more = btn(bar, "ellipsis", "", () => showChatMenu(more, menu));
      more.title = "聊天操作";
      more.setAttribute("aria-label", more.title);
      const menu = el("div", bar);
      menu.id = "chatMenu";
      if (typeof menu.showPopover === "function") menu.popover = "auto";
      else menu.hidden = true;
      for (const button of h.querySelectorAll("button")) {
        button.setAttribute("aria-label", button.title);
        if (button.title === "重试") {
          bar.prepend(button);
          continue;
        }
        if (!button.textContent)
          button.querySelector("u").textContent = button.title;
        menu.append(button);
      }
    }
  }
  const receiver = choice(
    scope,
    [
      ...g.bots.map((b) => [b.id, b.name]),
      ...(g.bots.length > 1 ? [["all", "全体成员"]] : []),
    ],
    focusBot,
    (v) => {
      if (!moveDraft(g.id + ":" + v)) {
        receiver.value = focusBot;
        return;
      }
      if (v !== "all")
        openChat(
          current,
          g,
          g.bots.find((b) => b.id === v),
        );
      else {
        focusBot = "all";
        teamView(current);
      }
    },
  );
  if (focusBot) receiver.value = focusBot;
  if (g.bots.length === 1) receiver.hidden = true;
  brief.placeholder =
    "给 " +
    (g.bots.find((b) => b.id === focusBot)?.name || "全体成员") +
    " 发消息…";
  $("#dispatch").lastChild.textContent = "发送";
  $("#dispatch").disabled = !!g.approval;
}
async function dispatch() {
  const text = brief.value.trim();
  if (!text) return notice("请先填写任务");
  const g = selectedGroup;
  if (g && archived(g)) return;
  if (g?.mode === "room") return sendRoom(g, text);
  if (g) {
    const id = scope.querySelector("select").value;
    const recipients = g.bots.filter((b) => b.id === id || id === "all");
    if (
      recipients.length === 1 &&
      busy(recipients[0]) &&
      ["parallel", "solo"].includes(g.mode)
    ) {
      const b = recipients[0];
      if (b.queued) return notice("该成员已有排队消息，请先撤回");
      b.queued = text;
      brief.value = "";
      refresh(g);
      return;
    }
    if (
      (g.mode === "relay" && g.bots.some(busy)) ||
      g.approval ||
      recipients.some((b) => busy(b) || b.state === "排队中")
    )
      return notice("请先等待当前步骤结束");
    if (
      recipients.length > 1 &&
      !g.isolate &&
      !confirm("多个 Bot 将共用同一目录，可能同时修改文件。确定发送？")
    )
      return;
    brief.value = "";

    return Promise.all(recipients.map((b) => run(g, b, text)));
  }
  const members = mode.value === "solo" ? [soloProfile()] : roster;
  if (!members.length) return notice("请先添加成员");
  if (members.some((b) => !current.agents.includes(b.agent)))
    return notice("部分引擎未安装，请切换引擎或重新检测");
  if (mode.value === "lead" && roster.length < 2)
    return notice("协调者模式至少需要两位成员");
  const isolate =
    !!current.head && !["relay", "solo"].includes(mode.value) && isolated;
  if (
    !isolate &&
    mode.value !== "relay" &&
    members.length > 1 &&
    !confirm("将共享当前目录，多个 Bot 可能同时修改文件。继续？")
  )
    return;
  const next = {
    id: uid(),
    p: { ...current },
    title: text,
    profile: chatTab.profile,
    teamId: chatTab.teamId,
    teamName: chatTab.teamName,
    mode: mode.value,
    isolate,
    time: now(),
    bots: members.map((b) => ({ ...b, id: uid(), log: [] })),
  };
  groups.unshift(next);
  selectedGroup = next;
  focusBot = null;
  brief.value = "";
  if (next.mode === "lead") return plan(next);
  return execute(next);
}
function updateDispatch(group) {
  const send = $("#dispatch");
  const targets = group?.bots.filter(b => busy(b) && (
    group.mode !== "parallel" || focusBot === "all" || b.id === focusBot
  )) || [];
  const stopping = targets.length > 0;
  const iconName = stopping ? "square" : "arrow-up";
  if (send.dataset.icon !== iconName) {
    send.dataset.icon = iconName;
    send.firstElementChild.replaceWith(icon(iconName));
  }
  if (stopping) {
    send.disabled = targets.every(b=>runs.get(b.id)?.stopping);
    send.lastChild.textContent = send.disabled ? "取消中" : targets.length > 1 ? "全部停止" : "停止";
  }
  const label = send.textContent.trim();
  send.setAttribute("aria-label", label);
  send.title = stopping ? label : label + " (" + shortcut() + ")";
  send.onclick = stopping ? () => {
    if (live(group)) targets.forEach(b => runs.get(b.id)?.stop());
  } : dispatch;
}
brief.onkeydown = (e) => {
  if (e.isComposing) return;
  if (!suggestions.hidden) {
    if (e.key === "Escape") {
      hideSuggestions();
      return;
    }
    if (
      e.key === "Tab" ||
      (e.key === "Enter" && !e.shiftKey && suggestions.querySelector(".avatar"))
    ) {
      e.preventDefault();
      suggestions.querySelector("button")?.click();
      return;
    }
  }
  if (sends(e)) {
    e.preventDefault();
    if (!$("#dispatch").disabled) dispatch();
  }
};
const drafts = new Map();
$("#inbox").onclick = () => {
  const d = el("dialog", document.body);
  d.className = "inbox";
  const head = row(d);
  el("h2", head, "跨项目任务");
  el("b", head);
  btn(head, "x", "", () => d.close());
  const search = el("input", d);
  search.placeholder = "搜索项目、主机、任务或 Bot";
  const box = el("div", d);
  const serviceBox = el("div", d);
  async function drawService() {
    try {
      const tasks = await serviceRequest("task.list");
      if (!d.open) return;
      serviceBox.replaceChildren();
      const filtered = tasks.filter(t => [t.id,t.botId,t.agent,t.root,t.target,t.state,t.origin,t.sessionId].join(" ").toLowerCase().includes(search.value.toLowerCase()));
      el("label", serviceBox, "Service API · " + filtered.length + " 次执行");
      for (const t of filtered.slice(0, 100)) {
        const line = row(serviceBox);
        const bot = profiles().find(b => b.id === t.botId);
        small(line, (bot?.name || t.agent) + " · " + t.origin + " · " + t.state + " · " + t.root + " · " + t.id);
        if (t.state === "running" || t.state === "cancelling")
          btn(line, "square", "停止", async () => {
            try { await serviceRequest("task.stop", {id: t.id}); await drawService(); }
            catch (error) { notice(error); }
          });
      }
      paint();
    } catch (error) { serviceBox.textContent = "Service API: " + error.message; }
  }
  function draw() {
    box.replaceChildren();
    const buckets = { 需要处理: [], 运行中: [], 待验收: [], 已完成: [] };
    for (const g of groups) {
      if (
        ![g.p.root, g.p.target, g.p.binding?.nodeId, g.title, ...g.bots.map((b) => b.name)]
          .join(" ")
          .toLowerCase()
          .includes(search.value.toLowerCase())
      )
        continue;
      const k =
        g.closed || archived(g)
          ? "已完成"
          : g.bots.some(busy)
            ? "运行中"
            : g.approval || g.bots.some((b) => b.state !== "已完成")
              ? "需要处理"
              : "待验收";
      buckets[k].push(g);
    }
    for (const [label, list] of Object.entries(buckets)) {
      if (!list.length) continue;
      el("label", box, label + " · " + list.length);
      for (const g of list) {
        const button = btn(box, "messages-square", g.title, async () => {
          d.close();
          try {
            const connected = await connect(g.p);
            if (!connected || key(connected) !== key(g.p))
              return notice("旧会话保留在原工作区，未自动迁移");
            openChat(connected, g, g.bots[0]);
          } catch (err) {
            notice(err);
          }
        });
        el("b", button);
        small(
          button,
          remoteLabel(g.p) +
            " / " +
            name(g.p) +
            " · " +
            g.bots.length +
            " Bots",
        );
      }
    }
    if (!box.children.length) small(box, "没有匹配的任务");
    paint();
  }
  const refresh = () => { draw(); void drawService(); };
  search.oninput = refresh;
  d.showModal();
  refresh();
  const timer = setInterval(refresh, 2500);
  d.onclose = () => {
    clearInterval(timer);
    d.remove();
  };
};
boot();

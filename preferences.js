import { installUpdateSettings } from "./update-ui.js";
const system = matchMedia("(prefers-color-scheme: light)");
export const light = () =>
  (localStorage.theme || "system") === "system"
    ? system.matches
    : localStorage.theme === "light";
export const terminalTheme = () =>
  light()
    ? {
        background: "#ffffff",
        foreground: "#24272c",
        cursor: "#24272c",
        selectionBackground: "#bbd8fc",
      }
    : { background: "#111216" };
export const editorTheme = () =>
  light() ? "ace/theme/tomorrow" : "ace/theme/tomorrow_night";
export const shortcut = () =>
  localStorage.sendKey === "mod"
    ? window.uwa.mac
      ? "⌘ Enter"
      : "Ctrl + Enter"
    : "Enter";
export const sends = (e) =>
  e.key === "Enter" &&
  !e.isComposing && e.keyCode !== 229 && e.which !== 229 && !e.repeat &&
  !e.shiftKey &&
  !e.altKey &&
  (localStorage.sendKey !== "mod" || (window.uwa.mac ? e.metaKey : e.ctrlKey));

export function preferences(tasks) {
  const d = document.createElement("dialog");
  d.className = "preferences";
  d.innerHTML =
    '<header><strong>设置</strong><b></b><button aria-label="关闭设置">×</button></header>';
  document.body.append(d);
  d.querySelector("button").onclick = () => d.close();
  const dispatch = document.querySelector("#dispatch");
  function apply() {
    document.body.classList.toggle("light", light());
    document.body.style.setProperty(
      "--chat-size",
      (Number(localStorage.chatSize) || 15) + "px",
    );
    document.body.classList.toggle("still", localStorage.motion === "off");
    document.dispatchEvent(new Event("motionchange"));
    dispatch.title =
      (dispatch.getAttribute("aria-label") || "发送") + " (" + shortcut() + ")";
    tasks().forEach((t) => {
      t.theme?.();
      t.resize?.(+localStorage.size || 14);
    });
  }
  function add(key, title, options, initial) {
    const row = document.createElement("label");
    row.textContent = title;
    const s = document.createElement("select");
    s.setAttribute("aria-label", title);
    for (const [value, name] of options) s.add(new Option(name, value));
    s.value = localStorage[key] || initial;
    if (s.selectedIndex < 0) s.value = initial;
    s.onchange = () => {
      localStorage[key] = s.value;
      apply();
    };
    row.append(s);
    d.append(row);
  }
  const sizes = Array.from({ length: 14 }, (_, i) => [i + 11, i + 11 + " px"]);
  add(
    "theme",
    "外观",
    [
      ["system", "跟随系统"],
      ["light", "浅色"],
      ["dark", "深色"],
    ],
    "system",
  );
  add("chatSize", "聊天字号", sizes, 15);
  add("size", "编辑器和终端字号", sizes, 14);
  add(
    "sendKey",
    "发送消息",
    [
      ["enter", "Enter"],
      ["mod", window.uwa.mac ? "⌘ Enter" : "Ctrl + Enter"],
    ],
    "enter",
  );
  add(
    "motion",
    "鸟群动画",
    [
      ["auto", "跟随系统"],
      ["off", "关闭"],
    ],
    "auto",
  );
  installUpdateSettings(d);
  document.querySelector("#settings").onclick = () => d.showModal();
  system.addEventListener("change", apply);
  apply();
}

// Keep form state and keyboard navigation on native selects.
function openMenu(s) {
  const menu = document.createElement("dialog");
  menu.className = "choices";
  menu.setAttribute("aria-label", s.getAttribute("aria-label") || "选择");
  const rect = s.getBoundingClientRect();
  for (const opt of s.options) {
    if (opt.hidden) continue;
    const button = document.createElement("button");
    button.textContent = opt.text;
    button.disabled = opt.disabled;
    button.setAttribute("aria-pressed", opt.selected);
    button.onclick = () => {
      menu.close();
      if (s.selectedIndex === opt.index) return;
      s.selectedIndex = opt.index;
      for (const type of ["input", "change"])
        s.dispatchEvent(new Event(type, { bubbles: true }));
    };
    menu.append(button);
  }
  if (!menu.childElementCount) return;
  document.body.append(menu);
  menu.onclose = () => {
    menu.remove();
    s.focus({ preventScroll: true });
  };
  menu.onpointerdown = (e) => {
    if (e.target === menu) menu.close();
  };
  menu.onkeydown = (e) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    const items = [...menu.querySelectorAll("button:enabled")];
    const i = items.indexOf(document.activeElement);
    const next =
      e.key === "Home"
        ? 0
        : e.key === "End"
          ? items.length - 1
          : i + (e.key === "ArrowDown" ? 1 : -1);
    items.at((next + items.length) % items.length)?.focus();
  };
  menu.style.minWidth = Math.max(160, rect.width) + "px";
  menu.showModal();
  menu.style.left =
    Math.max(8, Math.min(rect.left, innerWidth - menu.offsetWidth - 8)) + "px";
  menu.style.top =
    (rect.bottom + menu.offsetHeight + 12 < innerHeight
      ? rect.bottom + 5
      : Math.max(8, rect.top - menu.offsetHeight - 5)) + "px";
  menu.querySelector('[aria-pressed="true"]')?.focus();
}
for (const event of ["mousedown", "keydown"])
  document.addEventListener(
    event,
    (e) => {
      const s = e.target;
      if (!(s instanceof HTMLSelectElement) || s.disabled || s.multiple) return;
      if (
        event === "mousedown"
          ? e.button !== 0
          : ![" ", "Enter", "F4"].includes(e.key)
      )
        return;
      e.preventDefault();
      openMenu(s);
    },
    true,
  );

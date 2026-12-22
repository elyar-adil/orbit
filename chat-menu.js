import { Menu } from "@tauri-apps/api/menu";
import { LogicalPosition } from "@tauri-apps/api/dpi";

function fallback(anchor, menu) {
  const nativePopover = typeof menu.showPopover === "function";
  function close() {
    if (nativePopover) menu.hidePopover();
    else menu.hidden = true;
    events.abort();
  }
  const events = new AbortController();
  const options = { signal: events.signal };
  if (nativePopover) {
    if (menu.matches(":popover-open")) return menu.hidePopover();
    menu.showPopover();
    menu.addEventListener(
      "toggle",
      () => {
        if (!menu.matches(":popover-open")) events.abort();
      },
      options,
    );
  } else {
    menu.hidden = false;
    document.addEventListener(
      "pointerdown",
      (e) => {
        if (!menu.contains(e.target)) close();
      },
      options,
    );
    document.addEventListener(
      "keydown",
      (e) => {
        if (e.key === "Escape") close();
      },
      options,
    );
  }
  menu.addEventListener("click", close, { ...options, capture: true });
  function place() {
    if (!anchor.isConnected) return close();
    const r = anchor.getBoundingClientRect();
    const gap = 8;
    const above = r.top - gap * 2,
      below = innerHeight - r.bottom - gap * 2;
    const up = below < menu.scrollHeight && above > below;
    menu.style.maxHeight = Math.max(0, up ? above : below) + "px";
    menu.style.top =
      (up ? r.top - gap - menu.offsetHeight : r.bottom + gap) + "px";
    menu.style.left =
      Math.max(
        gap,
        Math.min(
          r.right - menu.offsetWidth,
          innerWidth - menu.offsetWidth - gap,
        ),
      ) + "px";
  }
  place();
  window.addEventListener("resize", place, options);
}

export async function showChatMenu(anchor, menu) {
  if (!window.__TAURI_INTERNALS__) return fallback(anchor, menu);
  const buttons = [...menu.querySelectorAll("button")].filter((b) => !b.hidden);
  let popup;
  try {
    popup = await Menu.new({
      items: buttons.map((button) => ({
        text: button.textContent.trim() || button.title,
        enabled: !button.disabled,
        action: () => {
          if (button.isConnected) button.click();
        },
      })),
    });
    if (!anchor.isConnected) return;
    const r = anchor.getBoundingClientRect();
    await popup.popup(
      new LogicalPosition(Math.round(r.left), Math.round(r.bottom + 4)),
    );
  } catch (error) {
    console.warn("Native menu unavailable", error);
    if (anchor.isConnected) fallback(anchor, menu);
  } finally {
    if (popup) await popup.close().catch(console.warn);
  }
}

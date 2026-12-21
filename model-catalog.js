const catalog = new Map();

export function modelControl(parent, { project, engine, value, change, load }) {
  if (engine !== "opencode") {
    const input = document.createElement("input");
    input.placeholder = "默认模型";
    input.setAttribute("aria-label", "模型");
    input.value = value;
    input.oninput = () => change(input.value.trim());
    parent.append(input);
    return input;
  }

  const picker = document.createElement("details");
  picker.className = "model-picker";
  picker.value = value;
  const label = document.createElement("summary");
  label.title = "选择 OpenCode 模型";
  picker.append(label);
  const popup = document.createElement("div");
  popup.className = "model-popup";
  picker.append(popup);
  const search = document.createElement("input");
  search.type = "search";
  search.placeholder = "搜索提供商或模型";
  search.setAttribute("aria-label", search.placeholder);
  const status = document.createElement("div");
  status.className = "hint";
  status.setAttribute("role", "status");
  const options = document.createElement("div");
  options.className = "model-options";
  const retry = document.createElement("button");
  retry.type = "button";
  retry.textContent = "刷新模型";
  popup.append(search, status, options, retry);
  parent.append(picker);
  let models = [];
  let loading = false;
  let failed = false;
  const key = JSON.stringify([project.target, project.port, project.root]);
  function updateLabel() {
    label.textContent = picker.value || "默认模型";
  }
  function render() {
    updateLabel();
    options.replaceChildren();
    const query = search.value.trim().toLowerCase();
    const filtered = models.filter((model) =>
      model.toLowerCase().includes(query),
    );
    status.textContent = loading
      ? "正在读取模型…"
      : failed
        ? "读取失败，请检查 OpenCode 的配置后重试。"
        : !models.length
          ? "未发现模型，请在 OpenCode 中配置提供商。"
          : !filtered.length
            ? "没有匹配的模型"
            : "";
    const entries = query ? filtered : ["", ...filtered];
    for (const model of entries) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = model || "使用 OpenCode 默认模型";
      button.classList.toggle("active", model === picker.value);
      button.onclick = () => {
        picker.value = model;
        change(model);
        updateLabel();
        picker.open = false;
        label.focus();
      };
      options.append(button);
    }
  }
  async function refresh(force) {
    if (loading) return;
    failed = false;
    const saved = catalog.get(key);
    if (!force && saved && Date.now() - saved.time < 60000) {
      models = saved.models;
      render();
      return;
    }
    loading = true;
    render();
    try {
      models = await load(project);
      catalog.set(key, { time: Date.now(), models });
    } catch {
      failed = true;
    } finally {
      loading = false;
      render();
    }
  }
  picker.ontoggle = () => {
    if (picker.open) {
      search.value = "";
      refresh(false);
      search.focus();
    }
  };
  picker.onfocusout = (event) => {
    if (event.relatedTarget && !picker.contains(event.relatedTarget))
      picker.open = false;
  };
  picker.onkeydown = (event) => {
    if (event.key === "Escape" && picker.open) {
      event.stopPropagation();
      picker.open = false;
      label.focus();
    }
    if (event.key === "ArrowDown" && event.target === search) {
      event.preventDefault();
      options.querySelector("button")?.focus();
    }
    if (event.key === "Enter" && event.target === search) {
      event.preventDefault();
      options.querySelector("button")?.click();
    }
  };
  search.oninput = render;
  retry.onclick = () => refresh(true);
  updateLabel();
  return picker;
}

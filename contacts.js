// Keep legacy entries intact so previous installations can still read them.
export function contacts(storage, kind) {
  const catalog = "uwa.contacts." + kind;
  if (storage.getItem(catalog) === null) {
    const records = new Map();
    const names = new Set();
    for (const key of Object.keys(storage).sort()) {
      if (!key.startsWith(kind + ":[")) continue;
      const items = JSON.parse(storage.getItem(key));
      for (const item of items) {
        if (!item.id || records.has(item.id)) continue;
        const base = item.name;
        let name = base,
          i = 2;
        while (names.has(name)) name = base + " " + i++;
        names.add(name);
        records.set(item.id, { ...item, name });
      }
    }
    storage.setItem(catalog, JSON.stringify([...records.values()]));
  }
  return JSON.parse(storage.getItem(catalog));
}

export function addContact(storage, kind, item) {
  const list = contacts(storage, kind);
  if (list.some((entry) => entry.name === item.name)) throw Error("名称已使用");
  storage.setItem("uwa.contacts." + kind, JSON.stringify([...list, item]));
}

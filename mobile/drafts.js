export function savedDrafts(storage, now = Date.now) {
  const prefix = "choraleDraft:",
    KEEP = 7 * 864e5;
  const pointer = (scope) => (scope ? "choraleLast:" + scope : prefix);
  // Named like a draft, so it is cleared away with them.
  const unsure = (key) => prefix + key + ":queued";
  const read = (name) => {
    try {
      const value = JSON.parse(storage.getItem(name));
      return typeof value?.text === "string" && Number.isFinite(value.at)
        ? value
        : null;
    } catch {
      return null;
    }
  };
  return {
    last(scope) {
      try {
        return storage.getItem(pointer(scope)) || null;
      } catch {
        return null;
      }
    },
    remember(key, scope) {
      try {
        if (key && storage.getItem(pointer(scope)) !== key)
          storage.setItem(pointer(scope), key);
      } catch {}
    },
    get(key) {
      return (key && read(prefix + key)?.text) || "";
    },
    set(key, text) {
      if (!key) return;
      try {
        if (text)
          storage.setItem(prefix + key, JSON.stringify({ text, at: now() }));
        else storage.removeItem(prefix + key);
      } catch {}
    },
    /** The last message sent to the Mac to wait, until it is known to be there. */
    unsure(key) {
      return key ? read(unsure(key)) : null;
    },
    setUnsure(key, record) {
      try {
        if (record)
          storage.setItem(unsure(key), JSON.stringify({ ...record, at: now() }));
        else storage.removeItem(unsure(key));
      } catch {}
    },
    /** Which draft another tab changed, and the words it had before. */
    changed({ key: name, oldValue }) {
      if (!name?.startsWith(prefix) || name === prefix) return null;
      let was = "";
      try {
        was = JSON.parse(oldValue)?.text ?? "";
      } catch {}
      return { key: name.slice(prefix.length).replace(/:queued$/, ""), was, queued: name.endsWith(":queued") };
    },
    prune(current) {
      try {
        for (let i = storage.length - 1; i >= 0; i--) {
          const name = storage.key(i);
          if (
            !name?.startsWith(prefix) ||
            name === prefix ||
            name === prefix + current
          )
            continue;
          const value = read(name);
          if (!value || now() - value.at > KEEP) storage.removeItem(name);
        }
      } catch {}
    },
  };
}

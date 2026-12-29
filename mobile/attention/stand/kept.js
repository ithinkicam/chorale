// What the Mac keeps for one conversation. Nothing is stored on the phone.
const troubles = {
  400: "Those words can’t be kept.",
  403: "Access to the bookmarks was refused (403).",
  404: "That message can’t be found on the Mac any more.",
  409: "This conversation changed, so nothing was changed here.",
  413: "That’s too long for one bookmark. Select a shorter passage.",
  422: "That looks like a password or key, so it isn’t kept.",
  423: "This conversation is private, so nothing from it is kept.",
  507: "There’s no more room for bookmarks here. Remove one first.",
};
export const troubleWith = (error) => troubles[error] ?? "Can’t reach the Mac. Trying again won’t add it twice.";
export const isShared = (one) => typeof one?.id === "string" && typeof one.text === "string" && Number.isFinite(one.at);
export const isKept = (one) =>
  isShared(one) && typeof one.source === "string" && Number.isInteger(one.start) && Number.isInteger(one.end) && typeof one.choir === "boolean";
const noBookmarks = { key: null, list: [], elsewhere: [], private: false, unread: 0, ready: false, trouble: "" };

async function askBookmarks(c, key, { path = "", id, change } = {}) {
  const query = new URLSearchParams({ agent: c.address, saw: key, ...(id && { id }) });
  const res = await fetch("api/bookmarks" + path + (change ? "" : "?" + query), {
    cache: "no-store",
    signal: AbortSignal.timeout(15000),
    ...(change && {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Chorale": "1" },
      body: JSON.stringify({ agent: c.address, saw: key, ...change }),
    }),
  });
  if (!res.ok) throw res.status;
  return res.json();
}

/** One conversation's bookmarks, read again when another conversation takes its place. */
function bookmarksOf(c, changed) {
  c.kept ??= noBookmarks;
  let asked = 0, missed = 0, waiting = 0;
  async function ask(key, change) {
    const turn = ++asked;
    waiting++;
    // An answer for a conversation that has gone, or an older one, says nothing now.
    const late = () => turn !== asked || key !== c.draftKey;
    try {
      const next = await askBookmarks(c, key, { change });
      if (!Array.isArray(next?.bookmarks) || !next.bookmarks.every(isKept) || !Array.isArray(next.elsewhere) || !next.elsewhere.every(isShared)) throw 0;
      if (late()) return;
      c.kept = { key, list: next.bookmarks, elsewhere: next.elsewhere, private: next.private === true, unread: next.unread ?? 0, ready: true, trouble: "" };
    } catch (error) {
      if (change) throw error;
      missed = Date.now();
      if (!late()) c.kept = { ...c.kept, trouble: troubleWith(error) };
    } finally {
      waiting--;
      changed();
    }
  }
  return {
    read: () => ask(c.draftKey),
    change: (key, change) => ask(key, change),
    message: (key, id) => askBookmarks(c, key, { path: "/source", id }),
    /** Drops the last conversation's bookmarks at once, and asks for this one's. */
    follow() {
      if (c.kept.key === c.draftKey) {
        // A phone can wake before it can reach the Mac.
        if (!waiting && !c.kept.ready && c.kept.trouble && Date.now() - missed > 7000) void ask(c.draftKey);
        return;
      }
      c.kept = { ...noBookmarks, key: c.draftKey };
      if (c.draftKey) void ask(c.draftKey);
    },
  };
}

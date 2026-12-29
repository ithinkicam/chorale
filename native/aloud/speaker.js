// Reads one reply through the helper beside this mod. The words go in a private
// file that the helper removes. `now` names the reading that is wanted, and has
// to stay fresh, so a reload or a crash can't leave the Mac talking.
const most = 2500;
const beat = 1000;
const look = 200;
const partway = "Reading stopped partway";

// Said one by one, digits take about six times as long as letters.
const weight = (part) => part.length + 5 * (part.match(/\d/g)?.length ?? 0);

/** Herdr ends a program after ten minutes, so a long reply takes several. */
export function batches(parts) {
  const out = [];
  let size = 0;
  for (const part of parts) {
    if (!out.length || size + weight(part) > most) {
      out.push([]);
      size = 0;
    }
    out.at(-1).push(part);
    size += weight(part);
  }
  return out;
}

/** Where a reply is now, or -1. Items move as a conversation grows and rolls. */
export function placeOf(items, mark) {
  if (!mark) return -1;
  const same = (item) => item?.role === "agent" && item.text.startsWith(mark.text);
  return same(items[mark.index]) ? mark.index : items.findLastIndex(same);
}

export function speaker({ exec, read, write, helper, folder }) {
  const now = folder + "/now";
  let current = null;
  let trouble = "";
  let made = 0;
  let known = null;
  let ours = null;
  let turn = Promise.resolve();
  const next = (task) => (turn = turn.then(task, task));
  const put = async (text) => {
    if (known === text) return;
    await write(now, text, known);
    known = text;
  };
  const end = (mine, words = "") => {
    if (current !== mine) return;
    current = null;
    trouble = words;
    // Another Conversation may have taken over, and then this isn't ours to end.
    return next(async () => {
      if (!current && ours && known?.startsWith(ours + " ")) await put("").catch(() => {});
    });
  };
  async function say(mine, words) {
    const text = JSON.stringify(words);
    const id = await next(async () => {
      if (current !== mine) return null;
      const id = (mine.id = Date.now().toString(36) + "-" + ++made);
      await write(`${folder}/${id}.words`, text, null);
      known = await read(now);
      await put(id + " 0");
      ours = id;
      return id;
    });
    if (!id) return "stopped";
    try {
      const { stdout } = await exec(helper, [folder, id], { timeout: 600000 });
      return stdout.trim().split("\n").at(-1);
    } catch (error) {
      // It takes the words away itself, unless it never ran.
      await write(`${folder}/${id}.words`, "", text).catch(() => {});
      throw error;
    }
  }
  return {
    get reading() { return current?.mark ?? null; },
    get trouble() { return trouble; },
    start(mark, parts, wanted, cx) {
      const mine = (current = { mark, beats: 0 });
      trouble = "";
      cx.notify();
      cx.spawn(async (cx) => {
        try {
          for (const words of batches(parts)) {
            const why = await say(mine, words);
            if (current !== mine) return;
            if (why === "done") continue;
            const [, app] = /^microphone (.+)$/.exec(why) ?? [];
            await end(mine, app ? `Not reading aloud while ${app} listens` : partway);
            return cx.notify();
          }
          await end(mine);
        } catch {
          await end(mine, partway);
        }
        cx.notify();
      });
      cx.spawn(async (cx) => {
        for (let since = 0; ; since += look) {
          await cx.sleep(look);
          if (current !== mine) return;
          if (!wanted()) {
            end(mine);
            return cx.notify();
          }
          if (since < beat || !mine.id) continue;
          since = 0;
          next(async () => {
            if (current === mine) await put(mine.id + " " + ++mine.beats);
          }).catch(() => {
            end(mine);
            cx.notify();
          });
        }
      });
    },
    stop() {
      trouble = "";
      return current ? end(current) : turn;
    },
    /** Herdr gives this a quarter of a second, so it can't wait its turn. */
    async close() {
      const said = known;
      const done = this.stop();
      if (ours && said?.startsWith(ours + " ")) await write(now, "", said).catch(() => {});
      await done;
    },
    /** For a Conversation that has just loaded: nothing it finds talking is its own. */
    quiet: () =>
      next(async () => {
        known = await read(now);
        if (known) await put("");
      }).catch(() => {}),
  };
}

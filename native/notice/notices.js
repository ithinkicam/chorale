const text = (value) => (typeof value === "string" ? value : "");

/** The agent a Herdr notice is about, or null when it is about something else. */
export function noticeAgent(notice) {
  if (notice?.action?.name !== "agent.focus") return null;
  return text(notice.action.args?.terminal) || null;
}

/**
 * What a Herdr notice says, with the singer's name in place of the program's
 * or the terminal's own.
 * The name is read once, so a later change of singer can't rewrite it. Without
 * a singer it keeps Herdr's own words. `what` is apart from `who` so that
 * shortening a long name never hides that someone needs Cami.
 */
export function nameNotice(notice, singers) {
  const { level, action } = notice;
  const title = text(notice.title);
  const body = text(notice.body);
  const row = singers.find((s) => s.address === noticeAgent(notice));
  // A terminal with a name of its own is called by that, not by its program.
  const [, called, news] = /^(.+) (finished|needs you)$/.exec(title) ?? [];
  const what = news ?? (row && title.startsWith(row.program + " ") ? title.slice(row.program.length + 1) : "");
  if (!what) return { who: title, what, body, level, action };
  if (!row?.face) return { who: called ?? row.program, what, body, level, action };
  const place = [row.program, body].filter(Boolean).join(" · ");
  return { who: row.name, what, body: place, level, action };
}

/**
 * Notices on show, newest first, with one for each agent. The copy that draws
 * them calls `look` on its own timer. Waking it from the copy that posts would
 * tie its timer to a copy that is about to close, and it would stop for good.
 */
export function noticeBoard({ now = Date.now, lasting = 8000, patience = 1500 } = {}) {
  let held = [];
  let next = 0;
  let looked = -Infinity;
  let changed = false;
  const keep = (wanted) => {
    const kept = held.filter(wanted);
    changed ||= kept.length !== held.length;
    held = kept;
  };
  return {
    /** False when nobody has looked lately, so the caller must show it. */
    post(notice, timeout) {
      if (now() - looked > patience) return false;
      const agent = noticeAgent(notice);
      const time = Number.isFinite(timeout) && timeout > 0 ? timeout : lasting;
      held = [
        { ...notice, id: next++, until: now() + time },
        ...held.filter((other) => noticeAgent(other) !== agent),
      ];
      changed = true;
      return true;
    },
    drop: (id) => keep((notice) => notice.id !== id),
    /** Whether there is anything to draw again since the last look. */
    look() {
      looked = now();
      keep((notice) => notice.until > looked);
      const redraw = changed;
      changed = false;
      return redraw;
    },
    /** An agent that needs Cami is never the one left out. */
    showing(most = 3) {
      const urgent = held.filter((n) => n.level === "error");
      const rest = held.filter((n) => n.level !== "error");
      const all = [...urgent, ...rest];
      return { shown: all.slice(0, most), more: Math.max(0, all.length - most) };
    },
  };
}

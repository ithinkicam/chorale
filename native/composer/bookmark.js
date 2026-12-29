// The last note a singer left, opened from beside the draft.
// docs/architecture/coming-back.md says who may see it.
import { div, svg } from "gpui-kit";
import { h_flex, v_flex, Button } from "gpui-base";
import { exec, hc, home, readTextFile, theme } from "herdr";
import { conversationOf } from "./people.js";
import { mostBytes, progress, savedNote } from "./left-note.js";
import { noteWords } from "./note-words.js";
import { wording } from "./terms.js";

const months = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
// The mod runtime has no Intl, so this writes the phone's date by hand.
function dateOf(time) {
  const date = new Date(time), hour = date.getHours();
  const minute = String(date.getMinutes()).padStart(2, "0");
  return `${months[date.getMonth()]} ${date.getDate()}, ${date.getFullYear()}, ${hour % 12 || 12}:${minute} ${hour < 12 ? "AM" : "PM"}`;
}

// The runtime has no hashing either. One conversation is open at a time.
let last = {};
async function fileOf(session) {
  if (last.session !== session) {
    const { code, stdout } = await exec("/sbin/sha256", ["-q", "-s", session]);
    const name = stdout.trim();
    if (code !== 0 || !/^[0-9a-f]{64}$/.test(name)) throw Error("No name for the note");
    last = { session, name };
  }
  return home() + "/.local/share/chorale/room/left/" + last.name;
}

/** Whether anyone wrote to the singer since a time, or null when that can't be told. */
function heardSince({ spoken, from }, time) {
  if (!spoken) return null;
  if (spoken.some((at) => at !== null && at >= time)) return true;
  return spoken.includes(null) || !(from < time) ? null : false;
}

/**
 * The note for the conversation just read, or null for none, a private
 * conversation, or a file that others could have read. Fails when it can't look.
 */
export async function readBookmark(agent, history) {
  const session = history && conversationOf(agent, history);
  if (!session) return null;
  const file = await fileOf(session);
  const { stdout, stderr } = await exec("/usr/bin/stat", ["-f", "%HT %Lp %z %N", file + ".private", file + ".json"]);
  // A mark that can't be looked for could still be there.
  if (stderr.trim().split("\n").some((line) => line && !line.endsWith("No such file or directory"))) return null;
  const found = /^Regular File [0-7]?00 (\d+) (.+)$/.exec(stdout.trim());
  if (!found || found[2] !== file + ".json" || Number(found[1]) > mostBytes) return null;
  const note = savedNote(await readTextFile(file + ".json"), wording);
  if (!note) return null;
  const record = JSON.parse((await hc(["get", agent.address, "--json"])).stdout);
  const now = { address: agent.address, created: record.created_ms, turn: record.turn, state: record.status?.state };
  return { ...note, path: history.path, progress: progress(note, now, heardSince(history, note.at), Date.now()) };
}

/** The note to offer: only ever the one for the conversation on screen. */
const noteFor = ({ left, history }) => (left && (!history || history.path === left.path) ? left : null);

export const noteOpen = (state) => !!noteFor(state) && state.opened === state.left.path;

export function closeNote(state) {
  state.opened = null;
  state.box.focus();
}

export function bookmarkButton(state, t) {
  const note = noteFor(state);
  if (!note) return [];
  const open = noteOpen(state);
  return [
    Button.new("bookmark")
      .flex_none()
      .px(6)
      .py(4)
      .rounded(6)
      .cursor_pointer()
      .accessibility_label("Where we left off")
      .tooltip("Where we left off")
      .when(open, (el) => el.bg(t.selected))
      .hover((s) => s.bg(t.selected))
      .focus((s) => s.bg(t.selected))
      .on_click((_e, cx) => {
        if (open) closeNote(state);
        else {
          state.opened = note.path;
          state.box.focus();
        }
        cx.notify();
      })
      .child(svg("mods/chorale-composer/bookmark.svg").size(20).text_color(t.accent)),
  ];
}

const rowOf = ([kind, words], i, t) =>
  div()
    .flex_none()
    .w_full()
    .when(kind === "strong", (el) => el.pt(6).font_semibold().text_color(t.accent))
    .when(i === 0, (el) => el.text_color(t.muted))
    .child(words);

const readOn = (state, t) =>
  Button.new("read-on")
    .px(12)
    .py(6)
    .rounded(6)
    .cursor_pointer()
    .bg(t.selected)
    .text_color(t.accent)
    .focus((s) => s.bg(t.hover))
    .on_click((_e, cx) => {
      closeNote(state);
      cx.notify();
    })
    .child("Read on");

/** The open note. It lies over the end of the messages, so they never move. */
export function openNote(state, name) {
  if (!noteOpen(state)) return [];
  const t = theme();
  const { heading, rows } = noteWords(state.left, name, dateOf(state.left.at));
  return [
    v_flex()
      .absolute()
      .inset_0()
      .p(14)
      .justify_end()
      .child(
        v_flex()
          .id("left-note")
          .role("status")
          .accessibility_label([heading, ...rows.map(([, words]) => words)].join(". "))
          // Otherwise a press or the wheel would reach the messages underneath.
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .on_scroll_wheel((_e, cx) => cx.stop_propagation())
          .w_full()
          .min_h(0)
          .rounded(8)
          .border(1)
          .border_color(t.accent)
          .bg(t.chrome)
          .child(
            v_flex()
              .id("left-words")
              .w_full()
              .min_h(0)
              .overflow_y_scroll()
              .p(16)
              .gap(6)
              .text_size(17)
              .text_color(t.foreground)
              .child(div().flex_none().text_size(20).font_semibold().child(heading))
              .children(rows.map((row, i) => rowOf(row, i, t))),
          )
          .child(h_flex().flex_none().px(16).py(12).child(readOn(state, t))),
      ),
  ];
}

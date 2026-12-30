import { View, div } from "gpui-kit";
import {
  h_flex,
  v_flex,
  Button,
  Textarea,
  TextareaState,
  ScrollHandle,
} from "gpui-base";
import {
  agents,
  terminals,
  focused,
  hc,
  shared,
  setShared,
  theme,
  checking,
  appHome,
  home,
  exec,
  pickFiles,
  nextCommand,
  readTextFile,
  writeTextFile,
  layoutOptions,
  window,
} from "herdr";
import * as fs from "fs/promises";
import { named, roster } from "./roster.js";
import { conversationOf, peopleKey, seatsKey } from "./people.js";
import { faceId, facePath, complete, poses } from "./faces.js";
import { robeColour } from "./liturgical.js";
import { noticing } from "./figure.js";
import { reduceMotionFrom } from "./pose.js";
import {
  restriction,
  deliver,
  wireDraft,
  identify,
  look,
  plan,
  sameSession,
} from "./delivery.js";
import { advance, carry, enqueue, newQueue, setAside } from "./queue.js";
import { active, showing, sessionKey, plainView, togglePlain } from "./mode.js";
import { readConversation } from "./reader.js";
import { observe, resume, returned, updateHistory, seen, holdSend } from "./follow.js";
import { presence } from "./presence.js";
import { held, lastStop } from "./stops.js";
import {
  attach,
  compose,
  localImages,
  keepDrafts,
  available,
} from "./attachments.js";
import { prepareReplies, readingPane, pickPage, readerCommand } from "./reading.js";
import { followUps, messages, portrait, previews } from "./messages.js";
import { lookForPicture } from "./pictures.js";
import { lookForDiagram } from "./diagrams.js";
import { bookmarkButton, closeNote, noteOpen, openNote, readBookmark } from "./bookmark.js";
import { speaker } from "./speaker.js";
import { aloud, aloudButton } from "./replies.js";
import { draftStore } from "./drafts.js";

const live = () => active(focused(), agents());
const selected = () => {
  const a = live();
  return showing(a, shared) ? a : null;
};
const people = () => shared(peopleKey) ?? shared(seatsKey);
const singerAt = (address) =>
  roster(named(agents(), terminals()), people()).rows.find((s) => s.address === address);
const faceIds = ({ face, hood }) => {
  if (!face || !hood) return [];
  const robe = robeColour();
  return poses.map((pose) => [pose, faceId(face, hood, pose, robe)]);
};
// The roster mod draws the portraits; this only notices when they are ready.
async function lookFor(singer, drawn) {
  let found = false;
  for (const [, id] of singer ? faceIds(singer) : []) {
    if (drawn.has(id)) continue;
    const svg = await fs
      .readFile(appHome() + "/" + facePath(id), "utf8")
      .catch(() => null);
    if (svg && complete(svg)) {
      drawn.add(id);
      found = true;
    }
  }
  return found;
}
const at = ({ address }) => agents().find((a) => a.address === address) ?? null;
const intent = (state, agent, anyway = false) =>
  plan(state.target, agent, {
    waiting: state.queue.waiting.length > 0,
    known: localImages(agent) && !!state.conversation,
    stop: lastStop(state.history?.items),
    now: Date.now(),
    anyway,
  });
const reduceMotion = async () =>
  reduceMotionFrom(await exec("defaults", ["read", "com.apple.universalaccess", "reduceMotion"]));
const snapshot = (args) =>
  exec(appHome() + "/mods/chorale-composer/snapshot", args);
function editor(id, send, sessions, typed, drafts) {
  const state = {
    id,
    images: [],
    queue: newQueue(),
    box: TextareaState.new({
      rows: 3,
      placeholder: "Type or dictate a message",
    }),
    scroll: ScrollHandle.new(),
    expanded: new Set(),
    pictures: new Map(),
    diagrams: new Map(),
    notice: "",
    note: "Opening conversation…",
  };
  state.attach = (source, cx) =>
    attach(state, source, cx, {
      active: () =>
        !!state.target && sessionKey(selected()) === sessionKey(state.target),
      pick: () => pickFiles({ prompt: "Attach", multiple: true }),
      run: (args) => snapshot([...args, ...keepDrafts(sessions)]),
    });
  state.box.on("paste_other", (_e, cx) => state.attach("paste", cx));
  wireDraft(
    state.box,
    (cx) => send(state, cx),
    (cx) => {
      if (!drafts.isApplying(state)) typed();
      state.notice = "";
      drafts.changed(state, state.box.value(), cx);
      cx.notify();
    },
  );
  return state;
}

export default class Conversation extends View {
  init(_props, cx) {
    this.sessions = new Map();
    this.replaced = [];
    this.nextId = 0;
    this.drawn = new Set();
    this.nextLook = 0;
    const folder = appHome() + "/mods/chorale-composer";
    this.aloud = aloud(
      speaker({
        exec,
        read: readTextFile,
        write: writeTextFile,
        helper: folder + "/aloud",
        folder: folder + "/.aloud",
      }),
      (state) => this.key !== null && sessionKey(selected()) === this.key && this.sessions.get(this.key) === state,
    );
    this.noticing = noticing({
      fs,
      home: appHome,
      robe: robeColour,
      wanted: (state) => this.free(state),
      still: reduceMotion,
    });
    this.drafts = draftStore({
      folder: () => home() + "/.local/share/chorale/drafts",
      read: readTextFile,
      write: writeTextFile,
      exec,
      conversationOf,
      now: Date.now,
    });
    if (checking()) return;
    this.aloud.quiet();
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        const state = this.sessions.get(this.key);
        if (
          state &&
          sessionKey(selected()) === this.key &&
          localImages(state.target)
        ) {
          const name = command.split(".").at(-1);
          if (name === "words") togglePlain(state, shared, setShared);
          else if (name === "aloud") this.aloud.latest(state, singerAt(state.target.address), cx);
          else readerCommand(state, name, cx);
        }
      }
    });
    cx.spawn(async (cx) => {
      for (;;) {
        const shown = this.sessions.get(this.key);
        const elsewhere = (state) =>
          !!shown &&
          state !== shown &&
          state.target?.address === shown.target?.address;
        for (const state of [...this.replaced, ...this.sessions.values()]) {
          if (elsewhere(state)) {
            if (carry(state.queue, shown.queue, "From before this terminal changed"))
              cx.notify();
          } else if (state.queue.waiting.length) this.pump(state, cx);
        }
        this.replaced = this.replaced.filter(({ queue }) =>
          queue.busy || queue.waiting.length || queue.aside.length,
        );
        await cx.sleep(500);
      }
    });
    cx.spawn(async (cx) => {
      for (;;) {
        const a = selected(),
          key = sessionKey(a);
        if (this.key !== key) {
          const leaving = this.sessions.get(this.key);
          leaving?.box.blur();
          if (leaving) {
            leaving.opened = null;
            this.drafts.flush(leaving, cx);
          }
          if (!a) this.key = null;
          if (a) {
            const identity = await identify(a.address, hc);
            if (sessionKey(selected()) !== key) continue;
            if (!identity) {
              this.key = null;
              cx.notify();
              await cx.sleep(1000);
              continue;
            }
            this.key = key;
            this.hidden = true;
            const old = this.sessions.get(key);
            if (!old || old.target.processKey !== identity) {
              if (old) await this.drafts.dispose(old, cx);
              if (sessionKey(selected()) !== key) continue;
              this.sessions.set(
                key,
                editor(
                  this.nextId++,
                  (s, c) => this.send(key, s, c),
                  this.sessions,
                  () => this.aloud.stop(),
                  this.drafts,
                ),
              );
            }
            const state = this.sessions.get(key);
            state.target = { ...a, processKey: identity };
            if (old && old !== state) this.replaced.push(old);
            if (old && old !== state) {
              state.notice = "New process · previous draft closed";
            }
            if (state.history) this.drafts.bind(state, a, state.history, cx, true);
            state.loading = null;
            state.nextRead = 0;
            state.box.focus();
          }
          cx.notify();
        }
        const state = this.sessions.get(key);
        this.drafts.tick(cx);
        if (a && Date.now() >= this.nextLook) {
          this.nextLook = Date.now() + 1000;
          if (await lookFor(singerAt(a.address), this.drawn)) cx.notify();
        }
        if (state?.page && state.wide) this.hidden = true;
        else if (state && this.hidden) {
          this.hidden = false;
          returned(state);
          cx.notify();
        }
        if (state && !state.wide && observe(state)) cx.notify();
        if (a && state) {
          lookForPicture(state, cx, exec, snapshot);
          lookForDiagram(state, cx, exec);
        }
        const holding = held(lastStop(state?.history?.items), Date.now());
        if (state && state.holding !== holding) {
          // A reset time passing changes what is drawn without any new record.
          state.holding = holding;
          if (!holding && state.notice.startsWith("Out of usage"))
            state.notice = "";
          cx.notify();
        }
        if (
          a &&
          state &&
          (!state.loading || Date.now() >= state.loading.expires) &&
          (Date.now() >= state.nextRead || !state.nextRead)
        ) {
          // A lost native callback must not block the rest of this session.
          const timeout = state.loading ? state.loading.timeout * 2 : 10000;
          const ticket = { timeout, expires: Date.now() + timeout };
          state.loading = ticket;
          cx.spawn(async (cx) => {
            const before = state.history;
            const current = () =>
              state.loading === ticket && state.history === before &&
              this.sessions.get(key) === state && sessionKey(selected()) === key;
            try {
              const result = await readConversation(a, before);
              if (!current()) return;
              const left = await this.look(state, a, result);
              if (!current()) return;
              if (JSON.stringify(left) !== JSON.stringify(state.left ?? null)) {
                if (!left) state.opened = null;
                state.left = left;
                cx.notify();
              }
              if (result !== state.history) {
                if (!(await prepareReplies(state, result, cx, current)) || !current()) return;
                seen(state, result);
                updateHistory(state, result);
                this.drafts.bind(state, a, result, cx, true);
                state.note = result
                  ? ""
                  : "No verified local transcript. Use Terminal to inspect the session.";
                cx.notify();
              } else if (!result) {
                this.drafts.bind(state, a, null, cx, true);
              }
            } catch {
              if (!current()) return;
              state.left = state.opened = null;
              updateHistory(state, null);
              this.drafts.bind(state, a, null, cx, true);
              state.note =
                "Couldn’t read this conversation. Open Terminal for live output.";
              cx.notify();
            } finally {
              if (state.loading === ticket) {
                state.loading = null;
                state.nextRead = Date.now() + 1500;
              }
            }
          });
        }
        await cx.sleep(200);
      }
    });
  }
  // The file has to be written before Herdr lets go, so this is awaited.
  async close() {
    await Promise.all([this.aloud.close(), this.drafts.close()]);
  }
  // A look that fails says nothing about the note, so the one already here stays.
  look(state, agent, history) {
    return readBookmark(agent, history).catch(() => (history?.path === state.left?.path ? state.left : null) ?? null);
  }
  // Whether a singer may look up: their conversation is in view and at its end,
  // with nothing being written and nothing that Cami has to be told.
  free(state) {
    if (plainView(state, shared) || layoutOptions().singer_looks_up === false || !window()?.visible) return false;
    const a = selected();
    if (!a || sessionKey(a) !== this.key || this.sessions.get(this.key) !== state) return false;
    if (state.reading || state.wide || state.notice || state.hold || state.importing || state.sending) return false;
    if (state.box.value() || state.images.length) return false;
    return !held(lastStop(state.history?.items), Date.now()) && singerAt(a.address)?.pose !== "waiting";
  }
  // Runs whichever singer is on screen, so a follow-up doesn't wait for a visit.
  pump(state, cx) {
    const { queue, target } = state;
    const agent = at(target);
    if (agent && !sameSession(target, agent)) {
      if (!queue.busy) setAside(queue, "Terminal changed");
      return cx.notify();
    }
    cx.spawn(async (cx) => {
      let begun = false;
      let noTurn = false;
      const changed = await advance(queue, {
        now: Date.now,
        resting: () => ["idle", "done", undefined].includes(at(target)?.status),
        look: () => look(target, hc),
        read: () => readConversation(target, state.history),
        stopped: (found) => !!lastStop(found.items),
        available: (images) => available(images, snapshot),
        send: async ({ text, images }, turn) => {
          const result = await deliver(
            target,
            at(target),
            compose(text, images),
            hc,
            () => at(target),
            () => null,
            Date.now,
            false,
            (record) => record.turn === turn,
          );
          begun = !!result.started;
          noTurn = result.sent && result.landed === "none";
          return result;
        },
      });
      if (!changed) return;
      if (begun && state.notice === "Queued") state.notice = "";
      else if (noTurn && (state.notice === "Queued" || !state.notice))
        state.notice = "Sent · nothing has started yet";
      state.nextRead = 0;
      cx.notify();
      if (begun) this.noticing.start(state, singerAt(target.address), cx);
    });
  }
  send(key, state, cx, anyway = false) {
    this.aloud.stop();
    if (
      this.key !== key ||
      sessionKey(selected()) !== key ||
      state.sending ||
      state.importing
    )
      return;
    const draft = state.box.value();
    if (state.images.length && !localImages(selected())) return;
    const text = compose(draft, state.images),
      target = state.target;
    if (!text.trim()) {
      state.notice = "Draft is empty";
      cx.notify();
      return;
    }
    const stop = () => lastStop(state.history?.items);
    const { queued, reason } = intent(state, live(), anyway);
    if (reason) {
      state.notice = reason + " · draft kept";
      cx.notify();
      return;
    }
    state.sending = true;
    state.notice = "";
    cx.notify();
    cx.spawn(async (cx) => {
      if (!(await available(state.images, snapshot))) {
        state.sending = false;
        state.notice = "Image unavailable · reattach before sending";
        cx.notify();
        return;
      }
      const fresh = await readConversation(target, state.history).catch(
        () => null,
      );
      const why = holdSend(state, fresh);
      if (why) {
        state.sending = false;
        state.notice = why;
        if (fresh && fresh !== state.history) {
          const before = state.history;
          const current = () => state.history === before && sessionKey(selected()) === key;
          if (await prepareReplies(state, fresh, cx, current) && current()) {
            updateHistory(state, fresh);
            this.drafts.bind(state, target, fresh, cx, true);
          }
        }
        state.nextRead = 0;
        cx.notify();
        return;
      }
      if (queued) {
        if (!fresh?.path) state.notice = "Can’t queue yet · draft kept";
        else {
          await this.drafts.flush(state, cx);
          const draftTarget = this.drafts.snapshot(state);
          enqueue(state.queue, { text: draft, images: state.images }, fresh.path);
          state.images = [];
          await this.drafts.clearAfterQueue(state, draft, cx, draftTarget);
          state.notice = "Queued";
        }
        state.sending = false;
        cx.notify();
        return;
      }
      await this.drafts.flush(state, cx);
      const draftTarget = this.drafts.snapshot(state);
      const { sent: ok, unsure, started, landed } = await deliver(
        target,
        selected(),
        text,
        hc,
        selected,
        stop,
        Date.now,
        anyway,
      );
      state.sending = false;
      if (ok) state.images = [];
      const noTurn = landed === "none" ? "Sent · nothing has started yet" : "";
      if (ok && state.box.value() === draft) {
        await this.drafts.clearAfterSend(state, draft, cx, draftTarget);
        if (noTurn) state.notice = noTurn;
      } else {
        if (ok) await this.drafts.clearAfterSend(state, draft, cx, draftTarget);
        state.notice = ok
          ? noTurn ? noTurn + " · edits kept" : "Sent · edits kept"
          : unsure
            ? "Check delivery · draft kept"
            : "Not sent · draft kept";
      }
      state.nextRead = 0;
      cx.notify();
      if (started) this.noticing.start(state, singerAt(target.address), cx);
    });
  }
  render() {
    const t = theme(),
      a = selected(),
      key = sessionKey(a);
    const state = this.sessions.get(key);
    const root = v_flex().size_full().min_h(0).bg(t.background);
    if (!a || !state || this.key !== key) {
      // Even a glance elsewhere takes the messages out of the window.
      this.hidden = true;
      return root.child(
        div()
          .p(18)
          .text_color(t.muted)
          .child("Checking recipient… Terminal remains available."),
      );
    }
    const row = singerAt(a.address);
    const singer = row && {
      ...row,
      files: Object.fromEntries(
        faceIds(row)
          .filter(([, id]) => this.drawn.has(id))
          .map(([pose, id]) => [pose, facePath(id)]),
      ),
    };
    const { queued, reason } = intent(state, a);
    const ready =
      !state.sending &&
      !state.importing &&
      (!!state.box.value().trim() || state.images.length > 0);
    const enabled = !reason && ready;
    // Usage can come back early, so Cami can try before the reset time.
    const anyway =
      !!reason &&
      !restriction(
        state.target,
        a,
        lastStop(state.history?.items),
        Date.now(),
        true,
      );
    const plain = plainView(state, shared);
    const now = presence(singer, state.history?.items ?? []);
    // A page being read stays up, so it has to say when nothing newer is coming.
    const lost =
      state.reading && !state.history ? "Can’t find this conversation" : "";
    const draftTrouble = this.drafts.trouble(state);
    const statusNote = now.pose === "waiting" ? now.label : "";
    const warnings = [
      statusNote,
      state.hold,
      state.notice,
      draftTrouble,
      lost,
      this.aloud.trouble(state),
    ].filter(Boolean);
    const warning = [...new Set(warnings)].join(" · ");
    const tag = state.importing
      ? "Attaching…"
      : state.sending
        ? "Sending…"
        : warning || now.label;
    const lastIndex = (state.history?.items.length ?? 0) - 1;
    const open = !state.reading && state.expanded.has(lastIndex);
    const color =
      warning || now.pose === "waiting"
        ? t.blocked
        : now.pose === "idle"
          ? t.muted
          : t.done;
    return root
      .on_key_down((event, cx) => {
        if (event.key !== "escape") return;
        if (this.aloud.reading) this.aloud.stop();
        else if (noteOpen(state)) closeNote(state);
        else return;
        cx.notify();
      })
      .child(
        h_flex()
          .relative()
          .flex_1()
          .min_h(0)
          .items_stretch()
          .when(!state.page || !state.wide, (el) =>
            el.child(messages(state, singer, people(), this.aloud, plain).min_w(0)),
          )
          .when(!!state.page, (el) => el.child(readingPane(state)))
          .children(openNote(state, singer?.name ?? a.address)),
      )
      .child(
        v_flex()
          .flex_none()
          .px(14)
          .py(10)
          .gap(6)
          .bg(t.chrome)
          .id("draft-area")
          .on_drop((event, cx) => state.attach(event.paths, cx))
          .child(
            h_flex()
              .items_center()
              .gap(8)
              .text_size(14)
              .when(!plain, el => el.child(this.noticing.draw(state, portrait(singer, now.pose, 40))))
              .when(plain, el => el.child(
                h_flex()
                  .id("show-portraits")
                  .role("button")
                  .accessibility_label("Show portraits in this conversation")
                  .flex_none()
                  .min_h(40)
                  .cursor_pointer()
                  .text_color(t.accent)
                  .tooltip("Show portraits in this conversation")
                  .on_click(() => togglePlain(state, shared, setShared))
                  .child("Faces"),
              ))
              .child(
                div()
                  .flex_1()
                  .min_w(0)
                  .truncate()
                  .text_color(t.foreground)
                  .child(
                    "To " +
                      (singer?.name ?? a.address) +
                      " · " +
                      (singer?.program ?? a.app),
                  ),
              )
              .when(!!now.detail, (el) =>
                el.child(
                  div()
                    .id("latest-activity")
                    .min_w(0)
                    .truncate()
                    .cursor_pointer()
                    .py(4)
                    .text_color(t.muted)
                    .hover((style) => style.text_color(t.foreground))
                    .on_click((_e, cx) => {
                      resume(state);
                      if (open) state.expanded.delete(lastIndex);
                      else state.expanded.add(lastIndex);
                      cx.notify();
                    })
                    .child((open ? "▾ " : "▸ ") + now.detail),
                ),
              )
              .when(!!state.reading, (el) =>
                el.child(
                  div()
                    .id("latest")
                    .cursor_pointer()
                    .px(8)
                    .py(4)
                    .rounded(6)
                    .bg(t.selected)
                    .text_color(t.accent)
                    .on_click((_e, cx) => {
                      resume(state);
                      cx.notify();
                    })
                    .child("↓ Latest"),
                ),
              )
              .when(!!tag, (el) => el.child(div().text_color(color).child(tag)))
              .when(this.drafts.canRestore(state), (el) =>
                el.child(
                  Button.new("restore-draft")
                    .flex_none()
                    .px(8)
                    .py(4)
                    .rounded(6)
                    .cursor_pointer()
                    .bg(t.surface)
                    .text_color(t.accent)
                    .hover((s) => s.bg(t.selected))
                    .focus((s) => s.bg(t.selected))
                    .accessibility_label("Restore previous draft for this conversation")
                    .tooltip("Restore the draft cleared before this")
                    .on_click((_e, cx) => {
                      this.drafts.restorePrevious(state, cx);
                    })
                    .child("Restore previous"),
                ),
              )
              .children(bookmarkButton(state, t))
              .children(aloudButton(this.aloud, state, singer, t))
              .when(localImages(a), (el) =>
                el.child(
                  div()
                    .id("read-file")
                    .flex_none()
                    .px(6)
                    .py(4)
                    .rounded(6)
                    .cursor_pointer()
                    .text_color(t.accent)
                    .hover((s) => s.bg(t.selected))
                    .tooltip("Open a document or image beside chat")
                    .on_click((_e, cx) => pickPage(state, cx))
                    .child("Open file"),
                ),
              )
              .when(localImages(a), (el) =>
                el.child(
                  div()
                    .id("attach")
                    .px(6)
                    .py(4)
                    .flex_none()
                    .rounded(6)
                    .text_color(t.accent)
                    .when(!state.importing && !state.sending, (button) =>
                      button
                        .cursor_pointer()
                        .hover((style) => style.bg(t.selected))
                        .on_click((_e, cx) => state.attach("pick", cx)),
                    )
                    .child("+ Image"),
                ),
              )
              .when(anyway, (el) =>
                el.child(
                  div()
                    .id("send-anyway")
                    .flex_none()
                    .px(10)
                    .py(4)
                    .rounded(6)
                    .bg(t.surface)
                    .text_color(ready ? t.accent : t.muted)
                    .when(ready, (button) =>
                      button
                        .cursor_pointer()
                        .hover((style) => style.bg(t.selected))
                        .on_click((_e, cx) => this.send(key, state, cx, true)),
                    )
                    .child("Send anyway"),
                ),
              )
              .child(
                div()
                  .id("send")
                  .role("button")
                  .accessibility_label(
                    (queued ? "Queue for the next turn" : "Send now") +
                      (reason ? ". Unavailable: " + reason : ""),
                  )
                  .tooltip(
                    reason ||
                      (queued ? "Goes when this turn ends" : "Goes straight away"),
                  )
                  .flex_none()
                  .px(10)
                  .py(4)
                  .rounded(6)
                  .bg(enabled ? t.accent : t.surface)
                  .text_color(enabled ? t.background : t.muted)
                  .when(enabled, (el) =>
                    el
                      .cursor_pointer()
                      .on_click((_e, cx) => this.send(key, state, cx)),
                  )
                  .child(queued ? "Queue ⌘↵" : "Send ⌘↵"),
              ),
          )
          .children(followUps(state, singer?.name ?? a.address, t))
          .when(state.images.length > 0, (el) => el.child(previews(state, t)))
          .child(
            div()
              .border(1)
              .border_color(t.accent)
              .bg(t.background)
              .rounded(6)
              .p(6)
              .text_size(16)
              .child(Textarea.new(state.box)),
          ),
      );
  }
}

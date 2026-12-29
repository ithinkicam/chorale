import { div, image } from "gpui-kit";
import { thumbnail } from "./attachments.js";
import { linkedText, openPage, replyWindow } from "./reading.js";
import { h_flex, v_flex, Button } from "gpui-base";
import { theme } from "herdr";
import { hold } from "./follow.js";
import { picture, sentMessage } from "./pictures.js";
import { noteName, speaker } from "./notes.js";
import { lastStop, stopText } from "./stops.js";
import { takeBack } from "./queue.js";
import { replyButton } from "./replies.js";

const describe = (step) => step.description || step.name || "Tool";

function elapsed(ms) {
  return ms < 1000 ? ms + " ms" : (ms / 1000).toFixed(1) + " s";
}

function stepRow(step, t) {
  const text = describe(step);
  const details = [
    step.name !== text && step.name,
    Number.isFinite(step.duration) && elapsed(step.duration),
    step.status ||
      (step.result === "Not run" ? "Not run" : step.result && "Returned"),
  ].filter(Boolean);
  return v_flex()
    .w_full()
    .min_w(0)
    .gap(2)
    .py(4)
    .child(div().w_full().text_size(15).text_color(t.foreground).child(text))
    .when(details.length > 0, (el) =>
      el.child(
        div().text_size(13).text_color(t.muted).child(details.join(" · ")),
      ),
    );
}

function activity(state, item, i, t) {
  const open = state.expanded.has(i);
  const count =
    item.steps.length +
    " tool " +
    (item.steps.length === 1 ? "call" : "calls");
  const latest = describe(item.steps.at(-1)).replace(/\s+/g, " ").slice(0, 240);
  return v_flex()
    .w_full()
    .min_w(0)
    .pl(12)
    .gap(2)
    .child(
      h_flex()
        .id("steps-" + i)
        .w_full()
        .min_w(0)
        .gap(6)
        .py(2)
        .cursor_pointer()
        .text_size(14)
        .text_color(t.muted)
        .hover((s) => s.text_color(t.foreground))
        .on_click((_e, cx) => {
          if (open) state.expanded.delete(i);
          else state.expanded.add(i);
          cx.notify();
        })
        .child(div().flex_none().child((open ? "▾ " : "▸ ") + count))
        .when(!open, (el) =>
          el.child(
            div()
              .flex_1()
              .min_w(0)
              .truncate()
              .child("· " + latest),
          ),
        ),
    )
    .when(open, (el) =>
      el.children(item.steps.map((step) => stepRow(step, t))),
    );
}

// One scroll child per history item: follow.js scrolls by item index.
function turnRow(who, me, leads, body, t, plain) {
  return h_flex()
    .flex_none()
    .items_start()
    .gap(10)
    .child(
      div()
        .w(40)
        .flex_none()
        .when(leads, (el) =>
          el.child(plain ? div().size(40) : portrait(me ? "director" : who, "idle", 40)),
        ),
    )
    .child(
      v_flex()
        .flex_1()
        .min_w(0)
        .gap(4)
        .when(leads, (el) =>
          el.child(
            div()
              .text_color(me ? t.accent : who?.note ? t.foreground : t.done)
              .font_semibold()
              .text_size(16)
              .child(me ? "Cami" : (who?.name ?? "Agent")),
          ),
        )
        .child(body),
    );
}
export function portrait(singer, pose, size) {
  const file =
    singer === "director"
      ? "mods/chorale-roster/director.svg"
      : singer?.files?.[pose];
  if (file) return image(file).size(size).flex_none();
  return singer
    ? div().size(size).text_size(20).child(singer.name[0])
    : div().w(size);
}

export function messages(state, singer, saved, aloud = null, plain = false) {
  const t = theme();
  const history = state.reading ?? state.history;
  const items = history?.items ?? [];
  const entries = replyWindow(state, history);
  const end = lastStop(items);
  // Each button makes its reply taller, so none come or go on a held page.
  if (!state.reading) state.readable = !!aloud?.on();
  const lines = items.map((item, i) => {
    if (item.role === "stop")
      return div()
        .flex_none()
        .w_full()
        .p(10)
        .rounded(8)
        .border(1)
        .border_color(t.blocked)
        .text_size(17)
        .text_color(t.blocked)
        .child(
          stopText(
            singer?.name ?? "Agent",
            state.target.app,
            item,
            Date.now(),
            item === end,
          ),
        );
    const me = item.role === "you";
    const note = item.role === "note";
    const who = note ? { name: noteName(item.from, saved, item.at), note } : singer;
    const leads = i === 0 || speaker(items[i - 1]) !== speaker(item);
    const body =
      item.role === "steps"
        ? activity(state, item, i, t)
        : item.role === "image"
          ? picture(state, item, i, singer?.name ?? "the agent")
          : div()
              .text_size(17)
              .text_color(t.foreground)
              .child(
                me
                  ? sentMessage(state, item, i)
                  : note
                    ? item.text
                    : linkedText(state, item.text, i, entries),
              );
    const read = item.role === "agent" && aloud && state.readable ? replyButton(aloud, state, items, i, singer, t) : [];
    return turnRow(who, me, leads, read.length ? v_flex().gap(4).child(body).children(read) : body, t, plain);
  });
  if (history?.truncated)
    lines.unshift(
      div()
        .text_color(t.muted)
        .child("Recent messages · Open Terminal for more"),
    );
  if (!lines.length)
    lines.push(
      div()
        .text_size(15)
        .text_color(t.muted)
        .child(
          state.note ||
            "No messages in the recent transcript. Open Terminal for full activity.",
        ),
    );
  return v_flex()
    .id("reading-" + state.id)
    .flex_1()
    .min_h(0)
    .px(18)
    .pt(14)
    .gap(17)
    .overflow_y_scrollbar()
    .mode("hover")
    .track_scroll(state.scroll)
    .on_scroll_wheel((event, cx) => {
      if (hold(state, event.delta.y)) cx.notify();
    })
    .children(lines)
    .child(div().h(1).flex_none());
}

export function previews(state, t) {
  return h_flex()
    .gap(8)
    .items_center()
    .children(
      state.images.map((path, i) =>
        h_flex()
          .gap(6)
          .items_center()
          .rounded(6)
          .bg(t.background)
          .p(5)
          .child(
            div()
              .id("preview-" + i)
              .cursor_pointer()
              .tooltip("View image")
              .on_click((_e, cx) =>
                openPage(state, { kind: "image", path }, cx),
              )
              .child(image(thumbnail(path)).w(76).h(48).rounded(4)),
          )
          .child(
            div()
              .text_size(13)
              .text_color(t.muted)
              .child("Image " + (i + 1)),
          )
          .child(
            div()
              .id("remove-image-" + i)
              .px(6)
              .py(4)
              .text_color(t.foreground)
              .when(!state.sending, (el) =>
                el
                  .cursor_pointer()
                  .hover((s) => s.bg(t.selected))
                  .on_click((_e, cx) => {
                    state.images = state.images.filter((p) => p !== path);
                    state.notice = "";
                    state.box.focus();
                    cx.notify();
                  }),
              )
              .child("×"),
          ),
      ),
    );
}

const plural = (n, word) => n + " " + word + (n === 1 ? "" : "s");

function followUp(state, item, place, t) {
  const { images, sending } = item;
  const words = [
    item.text.trim(),
    images.length && plural(images.length, "image"),
  ].filter(Boolean).join(" · ");
  const button = (label, action) =>
    Button.new("follow-up-" + label + "-" + item.id)
      .px(8)
      .py(4)
      .rounded(6)
      .cursor_pointer()
      .text_color(t.accent)
      .hover((s) => s.bg(t.selected))
      .focus((s) => s.bg(t.selected))
      .accessibility_label(label + " follow-up: " + words)
      .on_click((_e, cx) => {
        action();
        state.box.focus();
        cx.notify();
      })
      .child(label);
  const edit = () => {
    if (state.box.value().trim() || state.images.length || state.importing || state.sending) {
      state.notice = "Finish this draft first";
      return;
    }
    if (!takeBack(state.queue, item.id)) return;
    state.box.set_value(item.text);
    state.images = images;
    state.notice = "";
  };
  return h_flex()
    .gap(8)
    .items_center()
    .child(div().flex_none().text_color(item.why ? t.blocked : t.muted).child(place))
    .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(words.replace(/\s+/g, " ")))
    .when(!sending, (el) =>
      el.child(button("Edit", edit)).child(button("Remove", () => takeBack(state.queue, item.id))),
    );
}

/** What waits for the singer's turn to end, and what will only go if Cami sends it. */
export function followUps(state, name, t) {
  const { waiting, aside, note } = state.queue;
  const heading = (id, words, color) =>
    div().id(id).role("status").accessibility_label(words).text_color(color).child(words);
  if (!waiting.length && !aside.length) return [];
  return [
    v_flex()
      .id("follow-ups")
      .max_h(180)
      .overflow_y_scroll()
      .text_size(14)
      .gap(2)
      .when(aside.length > 0, (el) =>
        el
          .child(heading("set-aside", plural(aside.length, "follow-up") + " set aside · won’t send by themselves", t.blocked))
          .children(aside.map((item) => followUp(state, item, item.why, t))),
      )
      .when(waiting.length > 0, (el) =>
        el
          .child(heading("queued", plural(waiting.length, "follow-up") + " queued · " + (note || "next goes when " + name + " finishes"), t.muted))
          .children(waiting.map((item, n) => followUp(state, item, item.sending ? "Sending…" : n + 1 + ".", t))),
      ),
  ];
}

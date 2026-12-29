import { div, image } from "gpui-kit";
import { h_flex, v_flex, TextView } from "gpui-base";
import {
  appHome,
  exec,
  readTextFile,
  theme,
  pickFiles,
  focused,
  settings,
} from "herdr";
import { route, references, staticHtml } from "./links.js";
import { localImages } from "./attachments.js";
import { blocksOf } from "./blocks.js";
import { forViewer } from "./emoji.js";
import { plainer } from "./plainer.js";
import { diagramView } from "./diagrams.js";
import { drawingView, tableView } from "./tables.js";

function base(state) {
  return localImages(state.target) ? (focused()?.cwd ?? null) : null;
}
function directory(path) {
  return path.slice(0, path.lastIndexOf("/")) || "/";
}
function control(id, title, action) {
  const t = theme();
  return div()
    .id(id)
    .rounded(5)
    .px(7)
    .py(4)
    .text_size(14)
    .text_color(t.accent)
    .cursor_pointer()
    .hover((s) => s.bg(t.selected))
    .on_click((_e, cx) => action(cx))
    .child(title);
}
export function readerCommand(state, command, cx) {
  if (command === "read") return pickPage(state, cx);
  if (!state.page) return;
  if (command === "expand") {
    state.wide = !state.wide;
    cx.notify();
    return;
  }
  if (command !== "close") return;
  state.page = null;
  state.wide = false;
  state.back = [];
  state.box.focus();
  cx.notify();
}

export function openPage(state, target, cx, remember = true) {
  if (!target) {
    state.notice = "Unsupported link · try Terminal";
    cx.notify();
    return;
  }
  if (target.kind === "web") {
    cx.open_url(target.url);
    return;
  }
  if (!localImages(state.target)) return;
  if (remember && state.page && state.page.target.path !== target.path)
    state.back = [...(state.back ?? []), state.page.target].slice(-12);
  state.pageId = (state.pageId ?? 0) + 1;
  const page = (state.page = {
    target,
    id: state.id + "-" + state.pageId,
    loading: true,
  });
  cx.notify();
  cx.spawn(async (cx) => {
    try {
      if (target.kind === "image") {
        const result = await exec(
          appHome() + "/mods/chorale-composer/snapshot",
          ["preview", target.path],
        );
        const [file, ratio] = result.stdout.trim().split("\n");
        if (
          result.code !== 0 ||
          !/^[-a-f0-9]{36}\.png$/.test(file) ||
          !(Number(ratio) > 0)
        )
          throw Error();
        page.file = "mods/chorale-composer/.reader/" + file;
        page.ratio = Number(ratio);
      } else {
        const stat = await exec("/usr/bin/stat", ["-f", "%HT:%z", target.path]);
        if (stat.code !== 0 || !/^Regular File:\d+$/.test(stat.stdout.trim()))
          throw Error();
        if (Number(stat.stdout.split(":")[1]) > 1048576) {
          page.error = "This file exceeds the 1 MB reading limit.";
          return;
        }
        page.text = await readTextFile(target.path);
        if (typeof page.text !== "string") throw Error();
      }
    } catch {
      page.error =
        "Couldn’t read this local file. Check its location or open it in Terminal.";
    } finally {
      page.loading = false;
      if (state.page === page) cx.notify();
    }
  });
}
export function pickPage(state, cx) {
  cx.spawn(async (cx) => {
    try {
      const paths = await pickFiles({ prompt: "Read" });
      if (paths?.length)
        openPage(
          state,
          route(
            encodeURI(paths[0]).replace(/#/g, "%23").replace(/\?/g, "%3F"),
            "/",
          ),
          cx,
        );
    } catch {
      state.notice = "Couldn’t open the file picker";
      cx.notify();
    }
  });
}

// Keep only text from the displayed window. A tail read creates fresh item
// objects, so match unchanged replies by their complete source, not row number.
// GPUI elements and click handlers belong to one render and are never reused.
export function replyWindow(state, history) {
  if (state.prepared && state.prepared.history === history) {
    state.replyWindow = state.prepared;
    state.prepared = null;
  }
  const old = state.replyWindow;
  if (old && old.history === history) return old.entries;
  const entries = new Map();
  if (history?.path && old?.history?.path === history.path) {
    for (const { role, text } of history.items) {
      if (role === "agent" && old.entries.has(text))
        entries.set(text, old.entries.get(text));
    }
  }
  state.replyWindow = { history, entries };
  return entries;
}

function prepare(entries, text, cwd) {
  let reply = entries.get(text);
  if (!reply) {
    reply = { parts: blocksOf(plainer(text)), markdown: new Map() };
    entries.set(text, reply);
  }
  if (!reply.links || reply.cwd !== cwd) {
    reply.links = references(text, cwd);
    reply.cwd = cwd;
  }
  return reply;
}

// A cold transcript can exhaust Herdr's single-call budget. Keep drawing the
// previous window until the new one is ready, including when reading above it.
export async function prepareReplies(state, history, cx, current) {
  if (!history) return true;
  const pending = { replyWindow: state.prepared ?? state.replyWindow };
  const entries = replyWindow(pending, history);
  const cwd = base(state);
  let size = 0;
  for (const { role, text } of history.items) {
    if (role !== "agent" || entries.get(text)?.cwd === cwd) continue;
    if (size && size + text.length > 6000) {
      await cx.sleep(1);
      if (!current()) return false;
      size = 0;
    }
    const { parts, markdown } = prepare(entries, text, cwd);
    for (const part of parts)
      if (part.kind === "text") markdown.set(part.text, forViewer(part.text));
    size += text.length;
  }
  state.prepared = pending.replyWindow;
  return true;
}

export function linkedText(state, text, index, entries) {
  const cwd = base(state);
  const { links, parts, markdown } = prepare(entries, text, cwd);
  const id = "reply-" + state.id + "-" + index;
  const write = (words, name) => {
    if (!markdown.has(words)) markdown.set(words, forViewer(words));
    return TextView.markdown(id + "-" + name, markdown.get(words))
      .raw_html(false)
      .on_link_click((url, cx) => openPage(state, route(url, cwd), cx));
  };
  return v_flex()
    .gap(10)
    .children(
      parts.map((part, n) =>
        part.kind === "table"
          ? tableView(part, (cell, place) => write(cell, n + "-" + place))
          : part.kind === "drawing"
            ? drawingView(part, id + "-" + n)
            : part.kind === "diagram"
              ? diagramView(
                  state,
                  part,
                  id + "-" + n,
                  () => write(part.text, n),
                  (path, cx) => openPage(state, { kind: "image", path }, cx),
                )
            : write(part.text, n),
      ),
    )
    .when(links.length > 0, (el) =>
      el.child(
        h_flex()
          .flex_wrap()
          .gap(4)
          .children(
            links.map((target, i) =>
              control(
                "read-" + index + "-" + i,
                "↗ " + target.path.split("/").at(-1),
                (cx) => openPage(state, target, cx),
              )
                .tooltip(target.path)
                .bg(theme().chrome),
            ),
          ),
      ),
    );
}

function content(state, page, t) {
  const { target, id } = page;
  if (page.loading || page.error)
    return div()
      .text_color(t.muted)
      .child(page.error || "Opening…");
  if (page.file)
    return image(page.file)
      .w_full()
      .flex_none()
      .h(Math.max(1, (page.width ?? 360) / page.ratio));
  if (!page.text) return div().text_color(t.muted).child("Empty file");
  page.formatted ??= target.kind === "html"
    ? staticHtml(page.text)
    : forViewer(plainer(page.text));
  const view =
    target.kind === "html"
      ? TextView.html("html-" + id, page.formatted)
      : TextView.markdown("md-" + id, page.formatted).raw_html(
          false,
        );
  return view
    .selectable(true)
    .on_link_click((url, cx) =>
      openPage(state, route(url, directory(target.path)), cx),
    );
}
export function readingPane(state) {
  const page = state.page,
    t = theme(),
    { target } = page;
  const title = target.path.split("/").at(-1);
  return v_flex()
    .when(state.wide === true, (el) => el.w_full())
    .when(!state.wide, (el) => el.w_1_2())
    .min_w(0)
    .h_full()
    .bg(t.chrome)
    .p(8)
    .gap(6)
    .child(
      h_flex()
        .items_center()
        .gap(4)
        .when(!!state.back?.length, (el) =>
          el.child(
            control("reader-back", "‹ Back", (cx) =>
              openPage(state, state.back.pop(), cx, false),
            ),
          ),
        )
        .child(
          div()
            .flex_1()
            .min_w(0)
            .truncate()
            .text_size(15)
            .font_medium()
            .text_color(t.foreground)
            .child(title)
            .tooltip(target.path),
        )
        .child(
          control("reader-expand", state.wide ? "Split" : "Expand", (cx) => {
            readerCommand(state, "expand", cx);
          }),
        )
        .child(
          control("reader-refresh", "Reload", (cx) =>
            openPage(state, target, cx, false),
          ),
        )
        .child(
          control("reader-close", "Close ×", (cx) =>
            readerCommand(state, "close", cx),
          ),
        ),
    )
    .when(target.kind === "html" && !page.error && !page.loading, (el) =>
      el.child(
        h_flex()
          .items_center()
          .child(
            div()
              .flex_1()
              .text_size(13)
              .text_color(t.muted)
              .child("Static HTML"),
          )
          .child(
            control("reader-browser", "Open in Safari", (cx) =>
              cx.spawn(async (cx) => {
                try {
                  const r = await exec("/usr/bin/open", [
                    "-a",
                    "Safari",
                    target.path,
                  ]);
                  if (r.code) throw Error();
                } catch {
                  state.notice = "Couldn’t open Safari";
                  cx.notify();
                }
              }),
            ),
          ),
      ),
    )
    .child(
      v_flex()
        .id("page-" + page.id)
        .flex_1()
        .min_h(0)
        .bg(t.background)
        .rounded(6)
        .p(12)
        .overflow_y_scrollbar()
        .mode("hover")
        .text_size(16)
        .text_color(t.foreground)
        .child(
          v_flex()
            .id("page-content-" + page.id)
            .w_full()
            .flex_none()
            .when(!!page.file, (el) =>
              el.on_size_change((size, cx) => {
                const width = size.width / (settings().zoom || 1);
                if (width > 0 && Math.abs((page.width ?? 0) - width) > 1) {
                  page.width = width;
                  cx.notify();
                }
              }),
            )
            .child(content(state, page, t)),
        ),
    );
}

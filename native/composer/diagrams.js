import { div, image } from "gpui-kit";
import { appHome, theme } from "herdr";
import { blocksOf } from "./blocks.js";

// The library draws words at 13. This brings them up to the size of a reply.
const scale = 17 / 13;
// The drawing program clears its files after a day.
const fresh = 20 * 3600000;
const due = ({ file, at, tries }, now) =>
  file ? now - at > fresh : tries < 3 && now - at > 60000;

const colors = (t) => ({
  bg: t.background,
  fg: t.foreground,
  accent: t.accent,
  border: t.accent,
  muted: t.muted,
  surface: t.raised,
});

/** The next diagram on the page that hasn't been drawn, or null. */
export function undrawn(state, now) {
  for (const { role, text } of (state.reading ?? state.history)?.items ?? [])
    if (role === "agent" && text.includes("mermaid"))
      for (const { kind, source } of blocksOf(text)) {
        const known = state.diagrams.get(source);
        if (kind === "diagram" && (!known || due(known, now))) return source;
      }
  return null;
}

/** One finished drawing. A refusal is counted, as a busy Mac can cause one too. */
export async function drawOne(source, now, run, before) {
  try {
    const { code, stdout } = await run(source);
    const [file, wide, high, words] = stdout.trim().split("\n");
    const [width, height] = [Number(wide), Number(high)];
    if (code !== 0 || !/^[-a-f0-9]{36}\.png$/.test(file) || !(width > 0 && height > 0))
      throw Error();
    return { file: "mods/chorale-composer/.reader/" + file, width, height, words, at: now };
  } catch {
    return { file: null, at: now, tries: (before?.tries ?? 0) + 1 };
  }
}

export function lookForDiagram(state, cx, exec) {
  // A drawing changes the height of the page, so it waits while Cami is reading
  // further up. Herdr can't put the page back where it was.
  if (state.drawing || state.reading) return;
  const source = undrawn(state, Date.now());
  if (source === null) return;
  state.drawing = true;
  const folder = appHome() + "/mods/chorale-composer/";
  const run = (words) =>
    exec(
      "/usr/bin/env",
      // An app opened from the Dock isn't told where Node is.
      ["PATH=/opt/homebrew/bin:/usr/local/bin", "node", folder + ".diagram/main.js", "png", words, JSON.stringify(colors(theme())), folder + ".reader"],
      { timeout: 8000 },
    );
  cx.spawn(async (cx) => {
    const drawn = await drawOne(source, Date.now(), run, state.diagrams.get(source));
    state.drawing = false;
    if (state.reading) return;
    state.diagrams.set(source, drawn);
    cx.notify();
  });
}

/** The drawing, or `plain` when it can't be drawn. Its words stay readable meanwhile. */
export function diagramView(state, { source }, id, plain, open) {
  const known = state.diagrams.get(source);
  if (!known?.file) return plain();
  return div()
    .id(id)
    .w_full()
    .overflow_x_scroll()
    .child(
      div()
        .id(id + "-open")
        .flex_none()
        .cursor_pointer()
        .role("button")
        .accessibility_label((known.words ?? "Diagram.") + " Open it larger")
        .tooltip("Open it larger")
        .on_click((_e, cx) => open(appHome() + "/" + known.file, cx))
        .child(image(known.file).w(known.width * scale).h(known.height * scale).flex_none()),
    );
}

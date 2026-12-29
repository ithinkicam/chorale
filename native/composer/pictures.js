import { div, image } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme } from "herdr";
import { localImages, sent, thumbnail } from "./attachments.js";
import { openPage } from "./reading.js";

// The box keeps this height throughout, so a picture that turns up late never
// moves the words around it.
const made = {
  width: 360,
  height: 240,
  none: "Image · open Terminal to see it",
};
const small = { width: 200, height: 120, none: "Image · no longer kept" };
// The helper clears copies a day old, so one is made again before that.
const fresh = 20 * 3600000;
const due = ({ file, at, tries }, now) =>
  file ? now - at > fresh : tries < 3 && now - at > 60000;

/** The next picture on the page that needs a copy Herdr can show, or null. */
export function wanted(state, now) {
  for (const { role, path, text } of (state.reading ?? state.history)?.items ?? [])
    for (const each of role === "you" ? sent(text).images : role === "image" ? [path] : []) {
      const known = state.pictures.get(each);
      if (each && (!known || due(known, now))) return each;
    }
  return null;
}

/** Copies one picture, and counts refusals so it isn't tried for ever. */
export async function copy(path, now, run, helper, before) {
  try {
    if (thumbnail(path)) {
      // One Cami sent, which the helper keeps in a folder of its own.
      if ((await helper(["check", path])).code !== 0) throw Error();
    } else {
      // The helper refuses a linked file, but a folder could be a link too.
      const real = await run("/bin/realpath", [path]);
      if (real.code !== 0 || real.stdout.replace(/\n$/, "") !== path) throw Error();
    }
    const { code, stdout } = await helper(["preview", path]);
    const [file, ratio] = stdout.trim().split("\n");
    if (code !== 0 || !/^[-a-f0-9]{36}\.png$/.test(file) || !(Number(ratio) > 0))
      throw Error();
    return { file: "mods/chorale-composer/.reader/" + file, ratio: Number(ratio), at: now };
  } catch {
    return { file: null, at: now, tries: (before?.tries ?? 0) + 1 };
  }
}

export function lookForPicture(state, cx, run, helper) {
  if (state.picturing || !localImages(state.target)) return;
  const path = wanted(state, Date.now());
  if (!path) return;
  state.picturing = true;
  cx.spawn(async (cx) => {
    const before = state.pictures.get(path);
    state.pictures.set(path, await copy(path, Date.now(), run, helper, before));
    state.picturing = false;
    cx.notify();
  });
}

function framed(state, path, id, label, box) {
  const t = theme();
  const words = (text) => div().text_size(15).text_color(t.muted).child(text);
  if (!path) return words(box.none);
  const known = state.pictures.get(path);
  const frame = h_flex().h(box.height).min_w(0).items_center();
  if (!known?.file) return frame.child(words(known ? box.none : "Opening image…"));
  const width = Math.min(box.width, box.height * known.ratio);
  return frame.child(
    div()
      .id(id)
      .flex_none()
      .cursor_pointer()
      .role("button")
      .accessibility_label(label + ". Open it larger")
      .tooltip("Open it larger")
      .on_click((_e, cx) => openPage(state, { kind: "image", path }, cx))
      .child(image(known.file).w(width).h(width / known.ratio).rounded(6)),
  );
}

export const picture = (state, { path }, index, name) =>
  framed(state, path, "picture-" + index, "Image from " + name, made);

/** What Cami sent, with small images in place of their paths. */
export function sentMessage(state, item, index) {
  const { text, images } = sent(item.text);
  if (!images.length) return div().child(text);
  return v_flex()
    .gap(8)
    .when(!!text, (el) => el.child(div().child(text)))
    .child(
      h_flex()
        .flex_wrap()
        .gap(10)
        .children(
          images.map((path, i) =>
            framed(state, path, "sent-" + index + "-" + i, "Image " + (i + 1) + " you sent", small),
          ),
        ),
    );
}

// The snapshot helper is the sole source of paths sent to an agent.
// Never interpolate the user's filename or a clipboard string into a prompt.
const snapshot =
  /^\/[^\x00-\x20]*\/chorale-images\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.png$/i;
export function thumbnail(path) {
  if (!snapshot.test(path)) return null;
  return (
    "mods/chorale-composer/.thumbs/" + path.slice(path.lastIndexOf("/") + 1)
  );
}
export function localImages(agent) {
  return !!agent && !agent.address.includes("/") && !agent.tab.includes("/");
}
export async function importImages(paths, run) {
  const images = [];
  for (const file of paths) {
    const result = await run(file === null ? ["paste"] : ["file", file]);
    const path = result.stdout.trim();
    if (result.code !== 0 || !snapshot.test(path)) throw Error("Invalid image");
    images.push(path);
  }
  return images;
}
export function compose(text, images) {
  if (!images.length) return text;
  if (!images.every((path) => snapshot.test(path)))
    throw Error("Invalid attachment");
  return (
    (text.trim() ? text + "\n\n" : "") +
    "Please view the attached local image" +
    (images.length > 1 ? "s" : "") +
    ":\n" +
    images.join("\n")
  );
}

const request =
  /(?:^|\n\n)Please view the attached local images?:\n((?:[^\n]+\n){0,2}[^\n]+)\n*$/;
/** A sent message's words apart from the images `compose` added. */
export function sent(text) {
  const found = request.exec(text);
  const images = found?.[1].split("\n") ?? [];
  return found && images.every((path) => snapshot.test(path))
    ? { text: text.slice(0, found.index), images }
    : { text, images: [] };
}

export function attach(state, source, cx, { pick, run, active }) {
  if (state.importing || state.sending || !active()) return;
  if (!localImages(state.target)) {
    state.notice = "Use Terminal for remote images";
    cx.notify();
    return;
  }
  state.importing = true;
  state.notice = "";
  cx.notify();
  cx.spawn(async (cx) => {
    try {
      const paths =
        source === "pick" ? await pick() : source === "paste" ? [null] : source;
      if (!paths?.length) return;
      if (!active()) {
        state.notice = "Image skipped · recipient changed";
        return;
      }
      if (paths.length + state.images.length > 3) {
        state.notice = "Up to 3 images";
        return;
      }
      const added = await importImages(paths, run);
      if (active()) state.images.push(...added);
      else state.notice = "Image skipped · recipient changed";
    } catch {
      state.notice = "Couldn’t attach image · try a PNG or JPEG";
    } finally {
      state.importing = false;
      if (active()) state.box.focus();
      cx.notify();
    }
  });
}

export function keepDrafts(sessions) {
  const names = [];
  for (const state of sessions.values())
    for (const path of [
      ...state.images,
      ...[...(state.queue?.waiting ?? []), ...(state.queue?.aside ?? [])].flatMap(
        (item) => item.images,
      ),
    ]) {
      if (snapshot.test(path)) names.push(path.split("/").at(-1));
    }
  return names.length ? ["--keep", ...names] : [];
}
export async function available(images, run) {
  try {
    for (const path of images)
      if (!snapshot.test(path) || (await run(["check", path])).code !== 0)
        return false;
    return true;
  } catch {
    return false;
  }
}

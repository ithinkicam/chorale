import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdtemp, open, readFile, realpath, rm, rmdir, unlink, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { crc32 } from "node:zlib";
import { importImages, compose, sent } from "../native/composer/attachments.js";
import { JPEG_PREFIX, MAX_ENCODED_LEN, MAX_PHOTOS, MAX_SERVER_BYTES } from "../mobile/photos/rules.js";

export function validImages(images) {
  return (
    Array.isArray(images) &&
    images.length <= MAX_PHOTOS &&
    images.every((value) => {
      if (
        typeof value !== "string" ||
        value.length > MAX_ENCODED_LEN ||
        !value.startsWith(JPEG_PREFIX)
      )
        return false;
      const data = value.slice(JPEG_PREFIX.length);
      if (!data.startsWith("/9j/") || /[^a-zA-Z0-9+/=]/.test(data))
        return false;
      const bytes = Buffer.from(data, "base64");
      return (
        bytes.length <= MAX_SERVER_BYTES &&
        bytes.toString("base64") === data &&
        bytes.at(-2) === 255 &&
        bytes.at(-1) === 217
      );
    })
  );
}
export async function withPhotos(text, images, run) {
  if (!images.length) return text;
  const helper = join(
    homedir(),
    ".config/herdr-app/mods/chorale-composer/snapshot",
  );
  const folder = await mkdtemp(join(tmpdir(), "chorale-upload-"));
  const paths = [];
  try {
    for (const value of images) {
      const file = join(folder, paths.length + ".jpg");
      paths.push(file);
      await writeFile(file, Buffer.from(value.split(",")[1], "base64"), {
        mode: 0o600,
        flag: "wx",
      });
    }
    return compose(
      text,
      await importImages(paths, (args) => run(helper, args)),
    );
  } finally {
    await Promise.all(
      paths.map((path) =>
        unlink(path).catch((e) => {
          if (e.code !== "ENOENT") throw e;
        }),
      ),
    );
    await rmdir(folder);
  }
}

const largest = 50_000_000;
// Drawing takes memory for every pixel, however small the file is.
const mostPixels = 50_000_000;
// The conversation shows pictures 220 points tall, so 720 is sharp there.
const longest = { small: 720, large: 1800 };
const refuse = (status) => {
  throw Object.assign(Error("Cannot show this picture"), { status });
};

/** The width and height of a whole, undamaged PNG. Anything else is refused. */
function measure(bytes) {
  if (bytes.length < 45 || bytes.toString("latin1", 0, 16) !== "\x89PNG\r\n\x1a\n\0\0\0\rIHDR") refuse(422);
  const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20);
  if (!width || !height) refuse(422);
  if (width * height > mostPixels) refuse(413);
  for (let at = 8; at + 12 <= bytes.length; ) {
    const end = at + 8 + bytes.readUInt32BE(at);
    if (end + 4 > bytes.length || crc32(bytes.subarray(at + 4, end)) !== bytes.readUInt32BE(end)) break;
    if (bytes.toString("latin1", at + 4, at + 8) === "IEND") {
      // Made small, it would be less than a pixel across.
      if (Math.max(width, height) > longest.small * Math.min(width, height)) refuse(415);
      return { width, height };
    }
    at = end + 4;
  }
  return refuse(422);
}

/** What the phone calls a picture. It never learns or asks for a path. */
export const imageId = (path) =>
  createHash("sha256").update(path).digest("hex").slice(0, 32);

/** The pictures of one message: ones Cami sent, or one an agent made. */
export const pathsOf = ({ role, path, text }) =>
  role === "you" ? sent(text).images : role === "image" && path ? [path] : [];

/** What is at this path, or null unless it is a plain file with no link on the way. */
async function contents(path) {
  let file;
  try {
    // Without NONBLOCK, opening a pipe would wait for ever.
    file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const about = await file.stat();
    if (!about.isFile()) return null;
    // A made picture's path has no links in it. The system's own temporary
    // folder is one, so for a sent picture only the file itself is checked.
    if (!sent("Please view the attached local image:\n" + path).images.length) {
      const there = await lstat(path);
      if ((await realpath(path)) !== path || there.ino !== about.ino || there.dev !== about.dev) return null;
    }
    if (about.size > largest) refuse(413);
    return await file.readFile();
  } catch (error) {
    if (error.status) throw error;
    // Sent pictures are kept for a day.
    return null;
  } finally {
    await file?.close();
  }
}

// Two at a time, as each can take hundreds of megabytes while it is drawn.
let drawing = 0;
const waiting = new Set();
async function inTurn(work, signal) {
  signal?.throwIfAborted();
  if (drawing < 2) drawing++;
  else
    await new Promise((start, leave) => {
      waiting.add(start);
      signal?.addEventListener("abort", () => waiting.delete(start) && leave(signal.reason), { once: true });
    });
  try {
    return await work();
  } finally {
    const [next] = waiting;
    if (next) {
      waiting.delete(next);
      next();
    } else drawing--;
  }
}

/**
 * The picture with this name in the conversation, small enough for a phone.
 * Null when it isn't there. A huge one throws status 413, a damaged one 422,
 * and one too thin to see 415.
 * `signal` gives up its place in the queue when the page has gone.
 */
export async function picture(items, id, run, size = "large", signal) {
  const path = items.flatMap(pathsOf).find((each) => imageId(each) === id);
  return path ? inTurn(() => drawn(path, run, size), signal) : null;
}
/** The picture at a path that has no links in it, under the same rules. The caller says who may see it. */
export const pictureAt = (path, run, size = "large", signal) => inTurn(() => drawn(path, run, size), signal);
async function drawn(path, run, size) {
  const bytes = await contents(path);
  if (!bytes) return null;
  const { width, height } = measure(bytes);
  const folder = await mkdtemp(join(tmpdir(), "chorale-picture-"));
  try {
    // What was checked is what gets drawn, whatever happens to the file.
    const whole = join(folder, "whole.png"), copy = join(folder, "picture.jpg");
    await writeFile(whole, bytes, { mode: 0o600, flag: "wx" });
    const most = Math.min(longest[size], Math.max(width, height));
    const { code } = await run("/usr/bin/sips", ["-s", "format", "jpeg", "-s", "formatOptions", "80", "-Z", String(most), whole, "--out", copy]).catch((error) => {
      if (typeof error.code !== "number") throw error;
      return error;
    });
    if (code !== 0) refuse(422);
    return await readFile(copy);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

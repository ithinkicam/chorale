import { open } from "node:fs/promises";

const step = 1 << 20;
const before = 400000, after = 1500000, longest = 48 * step;

// What every program writes in the record a message began with.
const markOf = (app, id) =>
  app === "antigravity"
    ? /^\w+ (\d+)\/\d+$/.exec(id)?.[1].replace(/^\d+$/, '"step_index":$&,')
    : /^([\w:.+-]+)(?: [^/]*)?\/\d+$/.exec(id)?.[1];

async function find(file, mark) {
  const wanted = Buffer.from(mark), block = Buffer.alloc(step + wanted.length);
  for (let from = 0; ; from += step) {
    const { bytesRead } = await file.read(block, 0, block.length, from);
    const at = block.subarray(0, bytesRead).indexOf(wanted);
    if (at >= 0) return from + at;
    if (bytesRead < block.length) return -1;
  }
}

/** Where the line holding this byte starts. A picture in a message can put its ID megabytes in. */
async function lineStart(file, at) {
  for (let to = at; to > 0 && at - to < longest; to -= step) {
    const from = Math.max(0, to - step), block = Buffer.alloc(to - from);
    await file.read(block, 0, block.length, from);
    const found = block.lastIndexOf("\n");
    if (found >= 0) return from + found + 1;
    if (!from) return 0;
  }
  return at;
}

// The readers leave out a picture's own data too.
const wordsIn = (bytes) => bytes.toString("utf8").replace(/"data":"[A-Za-z0-9+/=]{1000,}"/g, '"data":""');

/**
 * The parts of a transcript to look for a message in: with what came before it,
 * and then from its own record, for a message whose start the page never had. The
 * page and its reader only go back so far, and a bookmark can be older.
 */
export async function around(path, app, id) {
  const mark = markOf(app, id);
  if (!mark) return [];
  const file = await open(path, "r");
  try {
    const at = await find(file, mark);
    if (at < 0) return [];
    const start = await lineStart(file, at), from = Math.max(0, start - before);
    const part = Buffer.alloc(at + after - from);
    const { bytesRead } = await file.read(part, 0, part.length, from);
    // A line cut at either end isn't JSON, and the readers pass over it.
    const read = part.subarray(0, bytesRead);
    return [read, read.subarray(start - from)].map(wordsIn);
  } finally {
    await file.close();
  }
}

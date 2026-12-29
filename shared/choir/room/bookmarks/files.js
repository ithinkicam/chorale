// Small private files, each there whole or not at all.
import { randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, readdir, rename, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

const missing = (error) => {
  if (error.code === "ENOENT") return null;
  throw error;
};

/** Whether the folder is there. Throws unless it is only for this Mac account. */
export async function isPrivate(folder) {
  const found = await lstat(folder).catch(missing);
  if (found && (!found.isDirectory() || found.uid !== process.getuid() || found.mode & 0o077)) throw Error("The bookmarks folder isn't private");
  return !!found;
}

/** A file's text, or null when there is none. */
export async function textIn(path, most) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch(missing);
  if (!file) return null;
  try {
    const found = await file.stat();
    if (!found.isFile() || found.uid !== process.getuid() || found.mode & 0o077 || found.size > most) throw Error("Not a bookmark");
    return await file.readFile("utf8");
  } finally {
    await file.close();
  }
}

/** The IDs of the files kept in a folder, checking each folder on the way to it. */
export async function idsIn(root, folder, valid) {
  if (!(await isPrivate(root)) || !(await isPrivate(dirname(folder))) || !(await isPrivate(folder))) return [];
  return (await readdir(folder)).filter((name) => name.endsWith(".json") && valid.test(name.slice(0, -5))).map((name) => name.slice(0, -5)).sort();
}

export async function save(root, path, value) {
  await isPrivate(root);
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await isPrivate(dirname(path));
  const draft = join(dirname(path), ".tmp-" + randomBytes(8).toString("hex"));
  try {
    await writeFile(draft, JSON.stringify(value) + "\n", { mode: 0o600, flag: "wx", flush: true });
    await rename(draft, path);
  } finally {
    await unlink(draft).catch(() => {});
  }
}

export const drop = (path) => unlink(path).catch(missing);

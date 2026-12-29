import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  sign,
  verify,
} from "node:crypto";
import { constants } from "node:fs";
import {
  chmod,
  link,
  mkdir,
  open,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { randomBytes } from "node:crypto";

// Separate from CHORALE_ROOM to avoid accidents and ordinary commands. It is
// not proof against an agent that reads the key or replaces it outside a sandbox.
export function camiKeyPaths(env = process.env) {
  const keyPath = resolve(
    env.CHORALE_ROOM_KEY ||
      join(env.HOME || homedir(), ".local/share/chorale/phone/cami-room.key"),
  );
  const pubPath = resolve(
    env.CHORALE_ROOM_PUB ||
      keyPath.replace(/\.key$/, "") + ".pub",
  );
  return { keyPath, pubPath };
}

function inside(parent, child) {
  const rel = relative(resolve(parent), resolve(child));
  return rel === "" || (!rel.startsWith("..") && !rel.startsWith(sep));
}

export function camiPayload({ id, at, text, to, project, re, links }) {
  return JSON.stringify([
    "chorale-room-cami-v1",
    id,
    at,
    text,
    to ?? null,
    project ?? null,
    re ?? null,
    links,
  ]);
}

export function signCamiNote(note, privateKey) {
  return sign(null, Buffer.from(camiPayload(note)), privateKey).toString("base64");
}

export function verifyCamiNote(note, publicKey) {
  const sig = note?.author?.sig;
  if (!publicKey || typeof sig !== "string" || !sig || note?.expression !== undefined)
    return false;
  try {
    return verify(
      null,
      Buffer.from(camiPayload(note)),
      publicKey,
      Buffer.from(sig, "base64"),
    );
  } catch {
    return false;
  }
}

async function readKeyFile(path, mustBePrivate) {
  let file;
  try {
    file = await open(
      path,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
  try {
    const found = await file.stat();
    if (!found.isFile() || found.size > 4096) throw Error("Invalid key file");
    if (mustBePrivate && found.mode & 0o077)
      throw Error("Key file must be private");
    return await file.readFile("utf8");
  } finally {
    await file.close();
  }
}

async function writeAtomic(path, body, mode) {
  const dir = dirname(path);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const { mode: dirMode } = await stat(dir);
  if (dirMode & 0o077) await chmod(dir, dirMode & 0o700);
  const draft = join(dir, ".tmp-" + randomBytes(8).toString("hex"));
  try {
    await writeFile(draft, body, { mode, flag: "wx" });
    await link(draft, path).catch((error) => {
      if (error.code !== "EEXIST") throw error;
    });
  } finally {
    await unlink(draft).catch(() => {});
  }
}

export async function readCamiPub(paths = camiKeyPaths()) {
  try {
    const pem = await readKeyFile(paths.pubPath, false);
    if (!pem) return null;
    const key = createPublicKey(pem);
    return key.asymmetricKeyType === "ed25519" ? key : null;
  } catch {
    return null;
  }
}

export async function ensureCamiKeys(paths = camiKeyPaths(), roomDir) {
  if (roomDir && (inside(roomDir, paths.keyPath) || inside(roomDir, paths.pubPath)))
    throw Error("Cami's signing key must live outside the Green Room folder");
  const existing = await readKeyFile(paths.keyPath, true);
  if (existing) {
    const privateKey = createPrivateKey(existing);
    if (privateKey.asymmetricKeyType !== "ed25519")
      throw Error("Signing key must be ed25519");
    const publicKey = createPublicKey(privateKey);
    if (!(await readKeyFile(paths.pubPath, false))) {
      await writeAtomic(
        paths.pubPath,
        publicKey.export({ type: "spki", format: "pem" }),
        0o600,
      );
    }
    return { privateKey, publicKey };
  }
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  await writeAtomic(
    paths.keyPath,
    privateKey.export({ type: "pkcs8", format: "pem" }),
    0o600,
  );
  const loaded = createPrivateKey(await readKeyFile(paths.keyPath, true));
  const pub = createPublicKey(loaded);
  await writeAtomic(
    paths.pubPath,
    pub.export({ type: "spki", format: "pem" }),
    0o600,
  );
  return { privateKey: loaded, publicKey: pub };
}

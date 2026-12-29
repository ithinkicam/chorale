import { createHmac, randomBytes } from "node:crypto";
import {
  camiKeyPaths,
  ensureCamiKeys,
  readCamiPub,
  signCamiNote,
} from "../../shared/choir/room/cami.js";
import {
  clearReaction,
  readReactions,
  signCamiReaction,
  writeReaction,
} from "../../shared/choir/room/reactions.js";
import {
  answered,
  apps,
  claimClientPost,
  findClientPost,
  newestNotes,
  newId,
  noteIds,
  readNote,
  roomFolder,
  stampFor,
  timeOf,
  writeNote,
} from "../../shared/choir/room/store.js";
import { singer } from "./seats.js";

const most = 50;

const faceURL = ({ name, face, app }) =>
  face
    ? singer(
        { seats: { note: { name, face, app } } },
        { address: "note", app, status: "idle" },
      )?.face ?? null
    : null;

function presenter() {
  // Tells authors apart without saying which conversation is which.
  const secret = randomBytes(32);
  const key = ({ session, name, app, cami, verified }) =>
    cami && verified
      ? "cami"
      : createHmac("sha256", secret)
          .update(JSON.stringify([session, name, app]))
          .digest("base64url")
          .slice(0, 16);
  const presentReaction = ({ mark, says, label, at, author }) => ({
    mark,
    says,
    label,
    at,
    author: {
      name: author.name,
      app: apps[author.app] ?? null,
      verified: author.verified,
      ...(author.cami && author.verified && { cami: true }),
      key: key(author),
    },
  });
  const presentNote = (
    { id, at, text, to, project, links, author, expression },
    answering,
    reactions = [],
  ) => ({
    id,
    at,
    text,
    to,
    project,
    links,
    ...(expression && { expression }),
    ...(answering && { answering }),
    ...(reactions.length && { reactions: reactions.map(presentReaction) }),
    author: {
      name: author.name,
      app: apps[author.app] ?? null,
      verified: author.verified,
      ...(author.cami && author.verified && { cami: true }),
      face: expression
        ? faceURL(author)?.replace(/\.svg$/, "-" + expression + ".svg") ?? null
        : faceURL(author),
      key: key(author),
    },
  });
  return { presentNote, presentReaction };
}

/** A page of the room as the phone shows it, ending before the given note. */
export function roomNotes(folder = roomFolder(), keyPaths = camiKeyPaths()) {
  const { presentNote } = presenter();
  const read = async (before) => {
    const camiPub = await readCamiPub(keyPaths);
    const all = await noteIds(folder);
    const { notes: found, missed } = await newestNotes(
      folder,
      before ? all.filter((id) => id < before) : all,
      { most: most + 1, camiPub },
    );
    // The page keeps what it has, rather than showing a hole.
    if (missed.length) throw Error("Cannot read a note");
    const page = found.slice(-most);
    return {
      notes: await Promise.all(
        page.map(async (n) =>
          presentNote(
            n,
            await answered(folder, n, found, camiPub),
            await readReactions(folder, n.id, camiPub),
          ),
        ),
      ),
      more: found.length > most,
    };
  };
  return read;
}

/** Posts one note signed as Cami, deduplicated by clientId. Wakes nobody. */
export function roomPost({
  folder = roomFolder(),
  keyPaths = camiKeyPaths(),
  now = Date.now,
} = {}) {
  const { presentNote } = presenter();
  let last = Promise.resolve();
  return ({ text, re, clientId }) => {
    const work = async () => {
      const { privateKey, publicKey } = await ensureCamiKeys(keyPaths, folder);
      const wantedRe = re ?? null;
      const matchesPost = (note) =>
        note?.author?.cami === true &&
        note.author.verified === true &&
        note.text === text &&
        (note.re ?? null) === wantedRe;
      // Check an already-saved client post before looking up `re`, in case
      // the answered note was removed after the first write succeeded.
      const savedId = await findClientPost(folder, clientId);
      if (savedId) {
        const existing = await readNote(folder, savedId, publicKey);
        if (matchesPost(existing))
          return presentNote(
            existing,
            await answered(folder, existing, [], publicKey),
            await readReactions(folder, existing.id, publicKey),
          );
      }
      const all = await noteIds(folder);
      // A marker with no note means an earlier try stopped before saving it.
      if (savedId && all.includes(savedId)) throw 409;
      let reply;
      if (wantedRe !== null) {
        reply = await readNote(folder, wantedRe, publicKey);
        if (!reply) throw 404;
      }
      const claim = savedId
        ? { id: savedId, fresh: true }
        : await claimClientPost(folder, clientId, newId(stampFor(all, now())));
      if (!claim.fresh) {
        const existing = await readNote(folder, claim.id, publicKey);
        if (matchesPost(existing))
          return presentNote(
            existing,
            await answered(folder, existing, reply ? [reply] : [], publicKey),
            await readReactions(folder, existing.id, publicKey),
          );
        throw 409;
      }
      const id = claim.id;
      const stampedAt = timeOf(id);
      const body = {
        v: 1,
        id,
        at: stampedAt,
        text,
        to: null,
        project: null,
        ...(re && { re }),
        links: [],
      };
      const note = {
        ...body,
        author: {
          name: "Cami",
          face: null,
          app: null,
          session: null,
          verified: true,
          cami: true,
          sig: signCamiNote(body, privateKey),
        },
      };
      await writeNote(folder, note);
      const saved = {
        ...body,
        author: {
          name: "Cami",
          face: null,
          app: null,
          session: null,
          verified: true,
          cami: true,
        },
      };
      return presentNote(
        saved,
        await answered(folder, saved, reply ? [reply] : [], publicKey),
      );
    };
    return (last = last.then(work, work));
  };
}

/** Saves or clears Cami's reaction on a note, signed with her key. Wakes nobody. */
export function roomReact({
  folder = roomFolder(),
  keyPaths = camiKeyPaths(),
  now = Date.now,
} = {}) {
  const { presentReaction } = presenter();
  let last = Promise.resolve();
  const react = async ({ id, mark }) => {
    const { privateKey, publicKey } = await ensureCamiKeys(keyPaths, folder);
    const target = await readNote(folder, id, publicKey);
    if (!target) throw 404;
    if (mark === null) {
      await clearReaction(folder, id, "cami");
    } else {
      const entry = { v: 1, noteId: id, mark, at: now() };
      await writeReaction(folder, id, "cami", {
        ...entry,
        author: {
          name: "Cami",
          app: null,
          session: null,
          verified: true,
          cami: true,
          sig: signCamiReaction(entry, privateKey),
        },
      });
    }
    const reactions = await readReactions(folder, id, publicKey);
    return { id, reactions: reactions.map(presentReaction) };
  };
  // In turn, so the last mark she picks is the one that stays.
  return (wanted) => {
    const work = () => react(wanted);
    return (last = last.then(work, work));
  };
}

import { encodePhoto, isValidJpegDataUrl, MAX_PHOTOS, validatePhotoFile } from "./encode.js";

export const EMPTY_PHOTO_DRAFT = { images: [], loading: false, error: "" };

function fresh() {
  return { images: [], pending: 0, error: "", generation: 0, queue: Promise.resolve(), snapshot: EMPTY_PHOTO_DRAFT };
}

/**
 * Session-keyed photo attachment store. Switching sessions never leaks photos
 * across recipients, and clearing cancels any in-flight encodes for that session.
 */
export function photoDrafts(convert = encodePhoto) {
  const entries = new Map();
  const listeners = new Set();

  const entryFor = (session) => {
    let entry = entries.get(session);
    if (!entry) {
      entry = fresh();
      entries.set(session, entry);
    }
    return entry;
  };

  const commit = (entry) => {
    entry.snapshot =
      entry.images.length === 0 && entry.pending === 0 && !entry.error
        ? EMPTY_PHOTO_DRAFT
        : { images: [...entry.images], loading: entry.pending > 0, error: entry.error };
    listeners.forEach((listener) => listener());
  };

  return {
    get: (session) => (session ? (entries.get(session)?.snapshot ?? EMPTY_PHOTO_DRAFT) : EMPTY_PHOTO_DRAFT),

    add(session, files) {
      if (!session) return;
      const entry = entryFor(session);
      entry.error = "";
      for (const file of files) {
        const problem = validatePhotoFile(file, entry.images.length + entry.pending);
        if (problem) {
          entry.error = problem;
          continue;
        }
        const started = entry.generation;
        entry.pending += 1;
        entry.queue = entry.queue.then(async () => {
          if (started !== entry.generation) return;
          let result;
          try {
            result = await convert(file);
          } catch {
            // The page says so in the same words as the phone page.
          }
          if (started !== entry.generation) return;
          entry.pending -= 1;
          if (result) entry.images.push(result);
          else entry.error = "A photo could not be read.";
          commit(entry);
        });
      }
      commit(entry);
    },

    removeAt(session, index) {
      const entry = entries.get(session);
      if (!entry || index < 0 || index >= entry.images.length) return;
      entry.images.splice(index, 1);
      entry.error = "";
      commit(entry);
    },

    restore(session, images) {
      const entry = entryFor(session);
      entry.generation += 1;
      entry.queue = Promise.resolve();
      entry.pending = 0;
      entry.images = images.filter(isValidJpegDataUrl).slice(0, MAX_PHOTOS);
      entry.error = entry.images.length < images.length ? "A photo could not be read." : "";
      commit(entry);
    },

    clear(session) {
      const entry = entries.get(session);
      if (!entry) return;
      entry.generation += 1;
      entry.queue = Promise.resolve();
      entry.pending = 0;
      entry.images = [];
      entry.error = "";
      commit(entry);
    },

    held: () => [...entries.values()].reduce((sum, { images, pending }) => sum + images.length + pending, 0),

    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

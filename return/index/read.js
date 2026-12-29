// node return/index/read.js
// Chorale's own shelf as it was last committed. The phone server runs it, since git is asked about every note.
import { fileURLToPath } from "node:url";
import { groups } from "../../playroom/list.js";
import { buildIndex } from "./index.js";

try {
  const shelf = buildIndex(fileURLToPath(new URL("../selection.json", import.meta.url)), { committed: true });
  // A project can point at sketches in the Playroom, by name only.
  const sketches = Object.fromEntries(groups.flatMap(({ items }) => items.map(({ name, title }) => [name, title])));
  process.stdout.write(JSON.stringify({ ...shelf, sketches }));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}

import { portrait, defaultInks } from "../../shared/choir/portraits.js";

/** A singer at rest: no flushed cheeks, and a level mouth. From Heather's Marlow. */
export function resting(person, inks = {}) {
  const rows = portrait({ ...person, pose: "idle", expression: undefined }, inks);
  const { ink, blush, skin, hair } = { ...defaultInks, ...inks };
  const swap = (x, y, from, to) => {
    if (rows[y][x] === from) rows[y][x] = to;
  };
  const own = skin[person.skin];
  for (let y = 24; y <= 26; y++) for (let x = 12; x <= 34; x++)
    swap(x, y, blush, person.style === 2 && (x === 12 || x === 34) ? hair[person.hair] : own);
  for (const [x, y] of [[20, 25], [20, 26], [26, 25], [26, 26], [21, 27], [25, 27]]) swap(x, y, ink, own);
  return rows;
}

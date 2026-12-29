/**
 * Names the items a record began, after that record and their order in it. An
 * item that later records add to keeps the name it started with.
 */
export function nameItems(items, record) {
  if (!record) return;
  let first = items.length;
  while (first && !items[first - 1].id) first--;
  items.slice(first).forEach((item, i) => (item.id = record + "/" + i));
}

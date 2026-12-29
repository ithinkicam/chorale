const lastTold = (id) => "chorale-return-told:" + id;

/** Whether a project says something else than when this browser last opened it. A private one is known by its mark, so its words are never stored. */
export function isNew({ id, changed, mark = changed }) {
  try {
    const told = localStorage.getItem(lastTold(id));
    return told !== null && told !== mark;
  } catch {
    return false;
  }
}
export function told({ id, changed, mark = changed }) {
  try {
    localStorage.setItem(lastTold(id), mark);
  } catch {}
}

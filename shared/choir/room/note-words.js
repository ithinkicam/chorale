/**
 * What an open note says, in order, on the phone and the Mac. Each row is a
 * label or a passage. Labels name when things were true, because a note is old.
 */
export function noteWords(note, name, date) {
  const since = { more: "More work followed.", writing: "Written during this turn.", ended: "At the last stop." }[note.progress];
  const rows = [["p", date + " · " + (since || "Later activity unknown.")], ["p", note.line]];
  if (note.next) rows.push(["strong", "Next"], ["p", note.next]);
  if (note.needs && note.suggests)
    rows.push(["strong", "Question when written"], ["p", note.needs], ["strong", name + " suggested"], ["p", note.suggests]);
  return { heading: "From " + name, rows };
}

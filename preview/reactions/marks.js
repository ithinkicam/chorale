// Every reaction is a whole sentence once a name is put in front of it, so it
// makes sense read aloud. None of them says yes: that could pass for approval.
export const reactions = {
  picked: { from: "singer", says: "picked this up", label: "Picked this up", rows: [
    "............", ".....kk.....", "....kook....", "....kook....", ".kkkkookkkk.", ".kwwwkkwwwk.",
    ".kwllwwllwk.", ".kwwwwwwwwk.", ".kwllllllwk.", ".kwwwwwwwwk.", ".kkkkkkkkkk.", "............"] },
  finished: { from: "singer", says: "finished this", label: "Finished this", rows: [
    "............", ".kkkkkkkkk..", ".kmmmkmmmk..", ".kmmmkmmmk..", ".kmmmkmmmk..", ".kmmmkmmmk..",
    ".kmmmkmmmk..", ".kmmkpkmmk..", ".kkkkpkkkk..", "....kpk.....", "....k.k.....", "............"] },
  read: { from: "cami", says: "read this", label: "Read it", rows: [
    "............", "............", ".kkkk..kkkk.", ".kwwwkkwwwk.", ".kwllwwllwk.", ".kwwwwwwwwk.",
    ".kwllwwllwk.", ".kwwwwwwwwk.", ".kkkkwwkkkk.", "....kkkk....", "............", "............"] },
  thanks: { from: "cami", says: "said thank you", label: "Thank you", rows: [
    "....kkkk....", "...kpppk....", "..kppkppkk..", "..kpkykpppk.", "..kppkppkk..", "...kpppk....",
    "....kkk.....", ".kk..g......", ".kgk.g.kk...", "..kggggk....", "....kg......", ".....g......"] },
  smile: { from: "cami", says: "smiled at this", label: "Made me smile", rows: [
    "............", "...kkkkkk...", "..kyyyyyyk..", ".kyyyyyyyyk.", ".kykyyyykyk.", ".kykyyyykyk.",
    ".kyyyyyyyyk.", ".kykyyyykyk.", ".kyykkkkyyk.", "..kyyyyyyk..", "...kkkkkk...", "............"] },
};
export const inks = { k: "#faf7ff", w: "#39305a", l: "#c4adff", o: "#ffcf9b", m: "#4f8f7c", p: "#e58bb0", y: "#a8792c", g: "#8deacb" };

// What the singer is handed with Cami's next message. It never starts a turn.
export function nextTurn(messages) {
  const lines = messages.filter((m) => m.reaction && reactions[m.reaction].from === "cami")
    .map((m) => `Cami ${reactions[m.reaction].says}: “${m.text.length > 60 ? m.text.slice(0, 57).trimEnd() + "…" : m.text}”`);
  return lines.length ? ["Reactions since your last turn. These are not requests, answers or approval.", ...lines] : [];
}

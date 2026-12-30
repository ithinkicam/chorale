// The room and projects load on demand. Their drafts can outlive the route that opened them.
export let pendingRoomNote = () => ({ sending: false, memoryOnly: false });
export function trackRoomNote(read: typeof pendingRoomNote) {
  pendingRoomNote = read;
}
export let pendingPassingThoughts = () => false;
export function trackPassingThoughts(read: typeof pendingPassingThoughts) {
  pendingPassingThoughts = read;
}
export let pendingMarginDraft = () => false;
export function trackMarginDrafts(read: typeof pendingMarginDraft) {
  pendingMarginDraft = read;
}

// A page left open keeps running the version it was opened with. This offers the
// new one, and never reloads by itself, which would lose the reader's place.
const updates = {
  button: document.querySelector("#update"),
  checked: 0,
  photos: () => [...chats.values()].some((c) => c.photos.images.length || c.photos.loading),
  sending: () => cami.pending || [...chats.values()].some((c) => c.pending),
};
function placeUpdate() {
  if (updates.button.hidden) return;
  const words = "New version · Reload" + (updates.photos() ? " (clears photos)" : "");
  if (updates.button.textContent !== words) updates.button.textContent = words;
  // A reload while a message is on its way would leave its draft to send twice.
  updates.button.disabled = updates.sending();
  if (app.firstChild !== updates.button) app.prepend(updates.button);
}
async function checkUpdate() {
  if (document.hidden || !updates.button.hidden || Date.now() - updates.checked < 60000) return;
  updates.checked = Date.now();
  try {
    const res = await fetch("version.txt", {
      cache: "no-store",
      signal: AbortSignal.timeout(10000),
    });
    const latest = (await res.text()).trim();
    if (!res.ok || !/^[0-9a-f]{12}$/.test(latest) || latest === pageVersion) return;
    updates.button.hidden = false;
    placeUpdate();
    onLayout();
  } catch {}
}
updates.button.onclick = () => location.reload();
document.addEventListener("visibilitychange", checkUpdate);
setInterval(checkUpdate, 300000);
// The Playroom opens in place of this page, which would lose photos without a word.
function askToLeave(asking) {
  const [words, stay, leave] = asking.children;
  let link;
  stay.onclick = () => asking.close();
  leave.onclick = () => location.assign(link.href);
  // Safari doesn’t focus a tapped link, so the dialog can’t give focus back by itself.
  asking.addEventListener("close", () => link.focus());
  return (to, e) => {
    const sending = updates.sending();
    if (!sending && !updates.photos()) return;
    e.preventDefault();
    link = to;
    const having = [...chats.values()].filter((c) => c.photos.images.length || c.photos.loading);
    const several = having.length > 1 || having[0]?.photos.images.length > 1;
    words.textContent = sending
      ? "A message is still on its way. Try again in a moment."
      : "Opening the " + places.previews + " clears the " + (several ? "photos" : "photo") + " you haven’t sent to " + new Intl.ListFormat("en").format(having.map(who)) + ".";
    leave.hidden = sending;
    leave.textContent = "Clear " + (several ? "them" : "it") + " and open the " + places.previews;
    asking.showModal();
    words.focus();
  };
}

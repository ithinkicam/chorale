// Pictures in a conversation. Each keeps its height from the start, so one that
// arrives late never moves the words around it.
function picturesOf({ by, images }, endpoint) {
  const sentByCami = by === "Cami";
  const all = document.createElement("span");
  all.className = sentByCami ? "pictures small" : "pictures";
  images.forEach((id, n) => {
    const label = sentByCami ? "Image " + (n + 1) + " you sent" : "Image from " + by;
    all.append(pictureOf(endpoint + "/images/" + id, label));
  });
  return all;
}
const refused = { 404: "not available", 413: "too large to show here", 415: "too thin to show here", 422: "damaged" };
function pictureOf(src, label) {
  const open = document.createElement("button");
  open.type = "button";
  const words = (text) => {
    const el = document.createElement("span");
    el.textContent = text;
    return el;
  };
  const load = () => {
    const img = document.createElement("img");
    img.alt = "";
    img.loading = "lazy";
    // Each one takes a look through the conversation, so a busy Mac gets a second go.
    let again = true;
    img.onload = () => {
      open.className = "";
      open.replaceChildren(img);
    };
    img.onerror = async () => {
      // A picture can't say why it failed, so this asks.
      const { status } = await fetch(src + "/small", { signal: AbortSignal.timeout(8000) }).catch(() => ({}));
      if (refused[status]) {
        const gone = words("Image · " + refused[status]);
        gone.className = "gone";
        return open.replaceWith(gone);
      }
      if (again) {
        again = false;
        return setTimeout(() => (img.src = src + "/small"), 3000);
      }
      open.className = "";
      open.setAttribute("aria-label", label + ". It didn’t load. Try again");
      open.replaceChildren(words("Image · didn’t load. Try again"));
      open.onclick = load;
    };
    img.src = src + "/small";
    open.className = "waiting";
    open.setAttribute("aria-label", label + ". Open it larger");
    open.onclick = () => showPicture(img, src, label);
    open.replaceChildren(img, words("Opening image…"));
  };
  load();
  return open;
}
const pictureBox = document.querySelector("#picture");
// The small one shows until the large one is here, and stays if it can't come.
function showPicture({ src: small }, src, label) {
  const view = pictureBox.querySelector("#pictureView");
  const img = document.createElement("img");
  img.src = small;
  img.alt = label;
  const large = new Image();
  large.onload = () => img.isConnected && (img.src = large.src);
  large.src = src;
  // A tap goes closer to that spot, and another goes back.
  img.onclick = ({ offsetX, offsetY }) => {
    const before = img.clientWidth;
    img.classList.toggle("near");
    const by = img.clientWidth / before;
    view.scrollTo(offsetX * by - view.clientWidth / 2, offsetY * by - view.clientHeight / 2);
  };
  view.replaceChildren(img);
  pictureBox.showModal();
}
pictureBox.querySelector("#pictureClose").onclick = () => pictureBox.close();
// A large picture takes a lot of an old phone's memory, so it goes when she's done.
pictureBox.addEventListener("close", () => pictureBox.querySelector("#pictureView").replaceChildren());

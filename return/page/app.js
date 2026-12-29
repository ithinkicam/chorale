const route = "#project=";
const main = document.querySelector("main");
const page = shelfView(main, { name: "Your shelf", home: "#", linkTo: (id) => route + encodeURIComponent(id) });
const title = () => main.querySelector("h1");
let shelf, opened;

function chosen() {
  if (!location.hash.startsWith(route)) return;
  try {
    return decodeURIComponent(location.hash.slice(route.length));
  } catch {}
}
function show(moved) {
  const from = opened, p = page.draw(shelf, chosen());
  opened = p?.id;
  document.title = p ? p.title + " · Your shelf" : "Your shelf";
  if (!moved) return;
  const card = !p && from !== undefined && page.cardOf(from);
  if (card) return card.focus();
  scrollTo(0, 0);
  title().focus({ preventScroll: true });
}
async function load(again) {
  try {
    const answer = await fetch("projects.json", { cache: "no-store" });
    if (!answer.ok) throw Error("No shelf there");
    shelf = readShelf(await answer.json());
    show(again);
    window.onhashchange = () => show(true);
  } catch {
    page.fail(() => load(true));
    if (again) title().focus();
  }
}
load();

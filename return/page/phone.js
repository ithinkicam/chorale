// Where each project stopped. Chorale's own come with the page. Those Cami keeps
// elsewhere are asked for when the shelf opens, and are only ever held in memory.
const projects = { y: 0, places: new Map(), opened: undefined, own: [] };
function holdOwn(own, unread, trouble = "") {
  const shelf = readShelf({ version: 1, projects: [...projectIndex.projects, ...own] });
  Object.assign(projects, { own, unreadOwn: unread, trouble, projects: shelf.projects, unread: shelf.unread + unread });
}
holdOwn([], 0);
async function askOwn() {
  try {
    const res = await fetch("api/shelf", { cache: "no-store", signal: AbortSignal.timeout(20000) });
    // A server from before there were any has nothing to say about them.
    if (res.status === 404) return holdOwn([], 0);
    if (!res.ok) throw res.status;
    const { projects: own, unread } = await res.json();
    if (!Array.isArray(own) || !Number.isInteger(unread)) throw 0;
    holdOwn(own, unread);
  } catch (error) {
    if (error === 403) holdOwn([], 0, "Access to your other projects was refused (403).");
    else holdOwn(projects.own, projects.unreadOwn, "Your other projects can’t be read right now." + (projects.own.length ? " What’s here may be out of date." : ""));
  }
}
const projectLink = (id) => "?view=projects" + (id ? "&project=" + encodeURIComponent(id) : "");

/** `returning` is a step back or forward, which goes to where the page was left. */
function projectsView(id, returning) {
  const { answered } = projects;
  projects.answered = false;
  const from = projects.opened;
  if (projects.seen) projects.places.set(from, projects.y);
  const known = projects.projects.some((p) => p.id === id);
  app.innerHTML =
    '<header class="chat"><a class="back" aria-label="Back to ' + (known ? "Projects" : "The choir") + '" href="' + (known ? projectLink() : "?view=agents") + '">' +
    icon("back") +
    "<small>" + (known ? "Projects" : "Choir") + '</small></a><div class="title">' + (known ? "" : "<h1>Projects</h1>") + "</div>" +
    aa +
    '</header><main tabindex="0" aria-label="Projects"></main><footer class="places">' +
    nav("projects") +
    "</footer>";
  const main = $("main"),
    view = shelfView(main, { linkTo: projectLink, extras: projectExtras, finish: (article, { id }) => openable(article, { project: id }) }),
    p = view.draw(projects, id);
  projects.seen = true;
  projects.opened = p?.id;
  document.title = (p ? p.title : "Projects") + " · Chorale";
  const card = !p && from && view.cardOf(from);
  main.scrollTop = projects.y = (returning && projects.places.get(p?.id)) || 0;
  if (card) card.focus({ preventScroll: returning });
  if (p || answered) return;
  // A project that isn't known yet may be one of the others.
  if (id) view.wait();
  const before = JSON.stringify([projects.projects, projects.unread, projects.trouble]);
  let down = false, late;
  function answer() {
    if (!main.isConnected) return;
    // A tap that has begun lands on what was there.
    if (down) return (late = true);
    if (id) {
      const inside = app.contains(document.activeElement);
      projects.answered = true;
      render(returning);
      if (inside) rest($("h1"));
    } else if (JSON.stringify([projects.projects, projects.unread, projects.trouble]) !== before) view.refresh(projects);
  }
  main.onpointerdown = () => (down = true);
  main.onpointerup = main.onpointercancel = () => setTimeout(() => {
    down = false;
    if (late) answer();
  }, 300);
  projects.asking ??= askOwn().finally(() => (projects.asking = null));
  projects.asking.then(answer);
}

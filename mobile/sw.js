// Takes over from an older worker while pages are open. It handles no requests,
// so nothing changes under them.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) =>
  event.waitUntil(self.clients.claim()),
);
self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data.json();
  } catch {}
  event.waitUntil(
    self.registration.showNotification(data.title || "Chorale", {
      body: data.body || "An agent needs you",
      data: { url: data.url },
    }),
  );
});
// A later tap says where she wants to be, so an earlier one is asked no more.
let newest;
/** Asks an open page to move by itself, again while a page the phone had paused wakes. Loading it here would lose photos she hasn't sent, so a page that never answers is left as it is. */
async function ask(client, url, tap) {
  for (let tries = 0; tries < 5 && tap === newest; tries++) {
    const heard = await new Promise((answer) => {
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = () => answer(true);
      setTimeout(() => answer(false), 2000);
      client.postMessage({ open: url, tap }, [port2]);
    });
    if (heard) return;
  }
}
async function visit(url) {
  const tap = (newest = crypto.randomUUID());
  const home = new URL(self.registration.scope).pathname;
  const open = await clients.matchAll({ type: "window", includeUncontrolled: true });
  // Either page can move by itself. The one used last comes first.
  const page = open.find((c) => {
    const { pathname } = new URL(c.url);
    return pathname === home || /^react(\/|$)/.test(pathname.slice(home.length));
  });
  const client = page ?? open[0];
  if (!client) return clients.openWindow(url);
  // First, because a paused page can't answer. The phone might never say it came
  // forward, so this doesn't wait long to ask.
  await Promise.race([
    client.focus().catch(() => {}),
    new Promise((done) => setTimeout(done, 2000)),
  ]);
  if (page) return ask(page, url, tap);
  await client.navigate(url).catch(() => {});
}
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const scope = self.registration.scope;
  let url = new URL(event.notification.data?.url || "./", scope).href;
  if (!url.startsWith(scope)) url = scope;
  event.waitUntil(visit(url));
});

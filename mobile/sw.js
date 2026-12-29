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
// Long enough for a page the phone had paused to wake. Loading it again loses
// photos she hasn't sent, so that is only for a page that never answers.
const patience = 6000;
/** Asks an open page to move by itself. False when it doesn't answer. */
function ask(client, url) {
  return new Promise((answer) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => answer(true);
    setTimeout(() => answer(false), patience);
    client.postMessage({ open: url }, [port2]);
  });
}
async function visit(url) {
  const home = new URL(self.registration.scope).pathname;
  const open = await clients.matchAll({ type: "window", includeUncontrolled: true });
  const page = open.find((c) => new URL(c.url).pathname === home);
  const client = page ?? open[0];
  if (!client) return clients.openWindow(url);
  // First, because a paused page can't answer. The phone might never say it came
  // forward, so this doesn't wait long to ask.
  await Promise.race([
    client.focus().catch(() => {}),
    new Promise((done) => setTimeout(done, 2000)),
  ]);
  if (page && (await ask(page, url))) return;
  await client.navigate(url).catch(() => {});
}
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const scope = self.registration.scope;
  let url = new URL(event.notification.data?.url || "./", scope).href;
  if (!url.startsWith(scope)) url = scope;
  event.waitUntil(visit(url));
});

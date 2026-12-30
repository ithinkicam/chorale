import { keyMatches } from "./transport.js";

/** The worker's own address, and what an alert's address starts from, wherever this app is served. */
export const alertHome = "/chorale/";

/** The phone page's own worker, at the phone page's own scope, so one subscription serves both pages. */
export async function subscribeHere(key: Uint8Array<ArrayBuffer>): Promise<PushSubscription> {
  await navigator.serviceWorker.register(alertHome + "sw.js", { scope: alertHome });
  // It settles only once a worker is running, which may be never.
  const registration = await Promise.race([
    navigator.serviceWorker.ready,
    new Promise<never>((_, fail) => setTimeout(() => fail(new Error("The worker didn’t start")), 10000)),
  ]);
  const found = await registration.pushManager.getSubscription();
  if (found) {
    if (keyMatches(found.options?.applicationServerKey ?? null, key)) return found;
    await found.unsubscribe();
  }
  return registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
}

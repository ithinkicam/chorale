// An alert was tapped with this app open. The worker asks the page to move by itself, because loading it again would
// lose photos not yet sent. It asks more than once, as a paused page may miss the first.
import { useSyncExternalStore } from "react";
import type { QueryClient } from "@tanstack/react-query";
import type { AnyRouter } from "@tanstack/react-router";
import { alertHome } from "../../talk/quiet/worker";
import { talkingSingers, type Singer } from "../../live-adapter";
import { places } from "../../../../../../playroom/places.js";

let taps = 0;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
/** Changes when an alert lands on the page already showing, so that page is drawn anew with nothing open over it. */
export const useAlertTaps = () => useSyncExternalStore(subscribe, () => taps, () => 0);

type Search = { agent?: string; june?: true; profile?: true };

/** What an alert asks for, or null when it isn't an address an alert carries. */
export function alertSearch(href: unknown): Search | null {
  if (typeof href !== "string") return null;
  let url: URL;
  try {
    url = new URL(href, location.origin + alertHome);
  } catch {
    return null;
  }
  if (url.origin !== location.origin || url.pathname !== alertHome || url.hash) return null;
  const view = url.searchParams.get("view") ?? undefined, agent = url.searchParams.get("agent") ?? undefined;
  if (view === undefined) return {};
  if (view !== "live" && view !== "profile") return null;
  return { ...(agent ? { agent } : { june: true }), ...(view === "profile" && { profile: true }) };
}

export function followAlerts(router: AnyRouter, client: QueryClient) {
  /** What the way back is called. Without a name, it is the list of singers. */
  const leaving = () => {
    const { pathname, search } = router.state.location as { pathname: string; search: Record<string, unknown> };
    if (pathname === "/room") return places.room;
    if (pathname === "/projects") return search.project ? "The project" : "Projects";
    if (search.links !== undefined) return "Links";
    if (search.agent) return client.getQueryData<{ name: string }>(["talk", search.agent])?.name ?? "The last conversation";
    return undefined;
  };
  // A phone that already has alerts may hold an older worker, whose taps load the page again. This never registers one.
  void navigator.serviceWorker?.getRegistration(alertHome).then((held) => held?.update()).catch(() => {});
  // The worker asks again until it is answered, so a page that was busy can hear an earlier tap after a later one.
  const heard = new Set<unknown>();
  navigator.serviceWorker?.addEventListener("message", ({ data, ports }) => {
    const search = alertSearch(data?.open);
    if (!search) return;
    ports[0]?.postMessage(true);
    if (heard.has(data.tap)) return;
    if (data.tap) heard.add(data.tap);
    const here = router.state.location, at = here.search as Search & { live?: true; links?: string };
    const june = search.june && client.getQueryData<{ agents: Singer[] }>(talkingSingers)?.agents.find((one) => one.june)?.address;
    const same = here.pathname === "/" && !at.live && at.links === undefined && at.profile === search.profile
      && at.agent === (june || search.agent) && (!!june || at.june === search.june);
    void router
      .navigate({ to: "/", search, replace: same, state: same ? here.state : { from: leaving() } } as never)
      .then(() => {
        if (here.pathname !== "/") return;
        taps++;
        listeners.forEach((listener) => listener());
      });
  });
}

// Read-only look at the real conversations, through the React route's own GET-only addresses.
// Nothing read is written to storage, and it is dropped on leaving.
import { useCallback, useMemo, useRef } from "react";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { queueFrom } from "../../../../mobile/queue.js";

const base = import.meta.env.BASE_URL;
/** Only a build served under /chorale/ has a Mac beside it. */
export const liveAvailable = base.startsWith("/chorale/");

export type Listed = { address: string; name: string; face: string | null; status: string };
/** One row of the list that can be answered. */
export type Singer = Listed & { pronouns: string | null; stopped?: true; remote?: true; june?: true; queued?: { waiting: number; aside: number } };
export type Line = { id?: string; by: string; text: string; pictures?: number };
export type Read = { name: string; status: string; transcript: boolean; face: string | null; turns: Line[] };

export class Refused extends Error {
  constructor(public status: number) {
    super("The Mac answered " + status);
  }
}

export function trouble(error: Error) {
  if (error instanceof Refused && error.status === 403) return "This device isn’t allowed to read conversations.";
  if (error instanceof Refused && error.status === 404) return "That singer has gone.";
  return "Can’t reach the Mac. Trying again.";
}

/**
 * What went wrong stays said until there is a new answer. With nothing read yet, Query drops the error each time it
 * asks again, and an alert that comes and goes would be read aloud every time.
 */
export function useSteady<T>({ data, error }: UseQueryResult<T>): { data: T | undefined; error: Error | null } {
  const last = useRef<Error | null>(null);
  if (error || data !== undefined) last.current = error;
  return { data, error: last.current };
}

async function get(path: string, signal: AbortSignal) {
  const response = await fetch(new URL("api/" + path, new URL(base, location.origin)), {
    cache: "no-store",
    signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
  });
  if (!response.ok) throw new Refused(response.status);
  return response.json();
}

// Nothing is retried or kept: a refusal shows at once, and leaving forgets what was read.
const once = { retry: false, networkMode: "always", gcTime: 0, staleTime: 0 } as const;

export const useSingers = () =>
  useSteady(useQuery({ ...once, queryKey: ["live"], queryFn: async ({ signal }) => ((await get("agents", signal)) as { agents: Listed[] }).agents, refetchInterval: 10000 }));

/** A message whose singer has gone, as the phone page's own list has it. */
export type LeftOver = { id: string; text: string; photos: number; sending: boolean; why: string };
export type Unsent = { name: string; items: LeftOver[] };
type Listing = { agents: Singer[]; unsent: Unsent[] };

const none: Unsent[] = [];

/** The list and its unsent messages come in one answer, so both are under one name. */
export const talkingSingers = ["talk-singers"];

const text = (value: unknown) => typeof value === "string";
function listingFrom(value: unknown): Listing {
  const { agents, unsent } = value as { agents: Singer[]; unsent?: Unsent[] };
  if (!Array.isArray(agents) || !agents.every((one) => text(one?.address) && text(one.name) && text(one.status))) throw Error("Not a list of singers");
  const left = (Array.isArray(unsent) ? unsent : []).map(({ name, items }) => ({ name: String(name), items: queueFrom({ aside: items }).aside as LeftOver[] }));
  return { agents, unsent: left.filter(({ items }) => items.length) };
}

/** Everyone who is running, asked for now. */
export const askSingers = async (signal: AbortSignal) => listingFrom(await get("talk/agents", signal));

/**
 * The list that can be answered, with the few extra facts its rows show. It is asked for again while it is on screen,
 * and once more on coming back to it. Everyone keeps the place they were first seen in, so a row stays put.
 */
export function useTalkingSingers({ on, watching }: { on: boolean; watching: boolean }) {
  const order = useRef(new Set<string>());
  // An answer from before the list was last left may no longer be allowed, so the unsent words wait for a new one.
  const since = useMemo(() => (watching ? Date.now() : Infinity), [watching]);
  const query = useQuery({
    ...once,
    queryKey: talkingSingers,
    enabled: (query) => on && (watching || !query.state.data),
    refetchInterval: 5000,
    queryFn: ({ signal }) => askSingers(signal),
    select: useCallback(({ agents, unsent }: Listing) => {
      for (const { address } of agents) order.current.add(address);
      const here = new Map(agents.map((singer) => [singer.address, singer]));
      return { singers: [...order.current].flatMap((address) => here.get(address) ?? []), unsent };
    }, []),
  });
  const { data, error } = useSteady(query);
  // A refusal takes the list away. A dropped connection leaves it, and says so.
  const kept = error instanceof Refused ? undefined : data;
  return { singers: kept?.singers, unsent: (query.dataUpdatedAt >= since && kept?.unsent) || none, error };
}

export const useLiveConversation = (address: string) =>
  useSteady(useQuery({
    ...once,
    queryKey: ["live", address],
    queryFn: async ({ signal }) => (await get("agents/" + encodeURIComponent(address), signal)) as Read,
    refetchInterval: 3000,
  }));

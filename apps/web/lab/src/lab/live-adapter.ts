// Read-only look at the real conversations, through the React route's own GET-only addresses.
// Nothing read is written to storage, and it is dropped on leaving.
import { useQuery } from "@tanstack/react-query";

const base = import.meta.env.BASE_URL;
/** Only a build served under /chorale/ has a Mac beside it. */
export const liveAvailable = base.startsWith("/chorale/");

export type Listed = { address: string; name: string; face: string | null; status: string };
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

async function get(path: string, signal: AbortSignal) {
  const response = await fetch(new URL("api/agents" + path, new URL(base, location.origin)), {
    cache: "no-store",
    signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
  });
  if (!response.ok) throw new Refused(response.status);
  return response.json();
}

// Nothing is retried or kept: a refusal shows at once, and leaving forgets what was read.
const once = { retry: false, networkMode: "always", gcTime: 0, staleTime: 0 } as const;

export const useSingers = () =>
  useQuery({ ...once, queryKey: ["live"], queryFn: async ({ signal }) => ((await get("", signal)) as { agents: Listed[] }).agents, refetchInterval: 10000 });

export const useLiveConversation = (address: string) =>
  useQuery({
    ...once,
    queryKey: ["live", address],
    queryFn: async ({ signal }) => (await get("/" + encodeURIComponent(address), signal)) as Read,
    refetchInterval: 3000,
  });

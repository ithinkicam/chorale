import type { Change, StandLink } from "./contract";

/** The same requests the phone page makes, to `path` beside the built page. */
export function standLink(agent: string, path = "api/bookmarks"): StandLink {
  const base = new URL(import.meta.env.BASE_URL, location.origin);
  async function ask(conversation: string, { under = "", id, change }: { under?: string; id?: string; change?: Change }) {
    const query = new URLSearchParams({ agent, saw: conversation, ...(id && { id }) });
    const response = await fetch(new URL(path + under + (change ? "" : "?" + query), base), {
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
      ...(change && {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Chorale": "1" },
        body: JSON.stringify({ agent, saw: conversation, ...change }),
      }),
    });
    if (!response.ok) throw response.status;
    return response.json();
  }
  return {
    read: (conversation) => ask(conversation, {}),
    change: (conversation, change) => ask(conversation, { change }),
    message: (conversation, id) => ask(conversation, { under: "/source", id }),
  };
}

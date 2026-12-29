import { useRef } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Refused, useSteady } from "../../live-adapter";
import { unattended } from "../delivery";
import { changeLinks, readLinkPicture, readLinks } from "../mac";

/** One link a singer wrote. `opens` is how this page may open it, if it can. */
export type Found = { id: string; singer: string; target: string; words: string; made: boolean; last: number; opens: "web" | "text" | "picture" | null; missing?: true };
type Listing = { collecting: boolean; links: Found[]; more: boolean };
export type Change = { forget: string } | { forgetAll: true } | { collect: boolean };
type Opened = { picture: string } | { text: string; same: boolean };

const ways = ["web", "text", "picture", null];
function listingFrom(value: unknown): Listing {
  const { collecting, links, more } = value as Listing;
  const good = (one: Found) => [one?.id, one?.singer, one?.target, one?.words].every((part) => typeof part === "string") && ways.includes(one.opens) && (one.opens !== "web" || one.target.startsWith("https://"));
  if (typeof collecting !== "boolean" || !Array.isArray(links) || !links.every(good)) throw Error("Not a list of links");
  return { collecting, links, more: more === true };
}

/** What the Mac allows now. It is asked again while it is on screen, so a link that became private leaves the page. */
export function useLinks({ words, singer, all }: { words: string; singer: string; all: boolean }) {
  // Query would put the last list back each time it asks again, not knowing that it was refused since.
  const refused = useRef(false);
  const query = useQuery({
    ...unattended,
    queryKey: ["links", words, singer, all],
    queryFn: async ({ signal }) => listingFrom(await readLinks("", { ...(words && { words }), ...(singer && { singer }), ...(all && { all: "1" }) }, signal)),
    placeholderData: refused.current ? undefined : keepPreviousData,
    gcTime: 0,
    refetchInterval: 15000,
  });
  if (query.error) refused.current ||= query.error instanceof Refused;
  else if (query.isSuccess && !query.isPlaceholderData) refused.current = false;
  const { data, error } = useSteady(query);
  return { data: refused.current ? undefined : data, error, refused: refused.current, look: () => void query.refetch() };
}

/** Forgets links, or turns collecting on and off, and waits for the list as it is afterwards. */
export function useLinkChange() {
  const client = useQueryClient();
  return useMutation({ ...unattended, mutationFn: (change: Change) => changeLinks(change), onSettled: () => client.invalidateQueries({ queryKey: ["links"] }) });
}

/** One note or picture, let go as soon as it is closed. */
export const useOpened = ({ id, opens }: Found) =>
  useQuery({
    ...unattended,
    queryKey: ["link", id],
    queryFn: async ({ signal }): Promise<Opened> => {
      if (opens === "picture") return { picture: await readLinkPicture(id, signal) };
      const { text, same } = (await readLinks("/text", { id }, signal)) as { text: unknown; same: unknown };
      if (typeof text !== "string") throw Error("Not a note");
      return { text, same: same !== false };
    },
    gcTime: 0,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });

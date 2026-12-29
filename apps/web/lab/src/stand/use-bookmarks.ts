import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { isKept, isShared, troubleWith } from "../../../../../mobile/attention/stand/kept.js";
import type { Bookmarks, Change, StandLink } from "./contract";

const nothing: Bookmarks = { bookmarks: [], elsewhere: [] };

/** Anything of another shape counts as a Mac that can't be reached. */
function checked(answer: Bookmarks): Bookmarks {
  const { bookmarks, elsewhere } = answer ?? {};
  if (!Array.isArray(bookmarks) || !bookmarks.every(isKept) || !Array.isArray(elsewhere) || !elsewhere.every(isShared)) throw 0;
  return answer;
}

/**
 * What the Mac keeps for one conversation. It is held under that conversation's key and forgotten on leaving,
 * so another conversation never starts with these. Nothing is stored in the browser.
 */
export function useBookmarks(link: StandLink, conversation: string | null) {
  const client = useQueryClient();
  const queryKey = ["stand", conversation];
  const current = useRef(conversation);
  const changes = useRef(0);
  useEffect(() => {
    current.current = conversation;
    return () => void (current.current = null);
  }, [conversation]);

  const { data, error, refetch } = useQuery<Bookmarks, number>({
    queryKey,
    enabled: conversation !== null,
    queryFn: async () => checked(await link.read(conversation!)),
    retry: false,
    gcTime: 0,
    staleTime: Infinity,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
    // A phone can wake before it can reach the Mac.
    refetchInterval: ({ state }) => (state.data === undefined && state.error !== null ? 7000 : false),
  });

  async function change(change: Change) {
    const turn = ++changes.current;
    const next = checked(await link.change(conversation!, change));
    // A read that began before this answer could be older than it. One for a conversation that has gone says nothing now.
    await client.cancelQueries({ queryKey });
    if (current.current !== conversation) return;
    // Answers can arrive out of order, and then neither is sure to be the latest. The Mac is asked again.
    if (turn === changes.current) client.setQueryData(queryKey, next);
    else await client.invalidateQueries({ queryKey });
  }

  return {
    kept: data ?? nothing,
    ready: data !== undefined,
    trouble: error === null ? "" : troubleWith(error),
    refresh: () => void refetch(),
    change,
  };
}

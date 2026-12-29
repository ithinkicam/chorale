import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { readShelf } from "../../../../../return/page/shelf.js";
import { useSteady } from "../live-adapter";
import { statusOf, unattended } from "../talk/delivery";
import { readBeside } from "../talk/mac";

type Passage = { note: string; path: string; heading: string; blocks: { text?: string; items?: string[] }[] };
export type Project = {
  id: string; title: string; state?: string; stopped: string; changed: string; returnLabel: string; source: string; updated: string;
  ideas: string[]; passages: Passage[]; group?: string; lead?: string; mark?: string;
};
export type Shelf = { projects: Project[]; sketches: Record<string, string>; troubles: string[]; settled: boolean; closed: string; retry?: () => void };

/** Chorale's own projects and the ones Cami keeps elsewhere, asked for apart. Both are only ever held in memory, and leaving forgets them. */
export function useShelf(): Shelf {
  const asked = { ...unattended, gcTime: 0, staleTime: 0 } as const;
  const ours = useQuery({ ...asked, queryKey: ["projects", "chorale"], async queryFn({ signal }) {
    const { projects, sketches } = await readBeside("projects", {}, signal);
    return { ...readShelf({ version: 1, projects }), sketches: (sketches ?? {}) as Record<string, string> };
  } });
  const others = useQuery({ ...asked, queryKey: ["projects", "elsewhere"], async queryFn({ signal }) {
    const { projects, unread } = await readBeside("shelf", {}, signal);
    if (!Number.isInteger(unread)) throw Error("Not a shelf");
    const found = readShelf({ version: 1, projects });
    return { ...found, unread: found.unread + unread };
  } });
  const chorale = useSteady(ours), elsewhere = useSteady(others);
  const { refetch } = ours;
  return useMemo(() => {
    const refused = statusOf(chorale.error), refusedElsewhere = statusOf(elsewhere.error);
    // Without the grant for Chorale's own, nothing private is shown either, whatever its shelf last said.
    const mine = chorale.data, theirs = refused === 403 ? undefined : elsewhere.data;
    const unread = (mine?.unread ?? 0) + (theirs?.unread ?? 0), ids = new Set(mine?.projects.map(({ id }) => id));
    return {
      projects: [...(mine?.projects ?? []), ...(theirs?.projects ?? []).filter(({ id }) => !ids.has(id))] as Project[],
      sketches: mine?.sketches ?? {},
      settled: refused === 403 || ((!!mine || !!chorale.error) && (!!theirs || !!elsewhere.error)),
      closed: refused === 403 ? "This device isn’t allowed to read your projects."
        : refused === 404 ? "Projects are switched off here on the Mac. The phone page still has them."
        : chorale.error && !mine ? "Chorale’s list of projects couldn’t be read. Your projects haven’t been touched, and you can still put down a thought below." : "",
      ...(chorale.error && !mine && ![403, 404].includes(refused) && { retry: () => void refetch() }),
      troubles: [
        unread === 1 ? "One project’s note couldn’t be read, so it isn’t shown." : unread ? "Some projects’ notes couldn’t be read, so they aren’t shown." : "",
        chorale.error && mine ? "Chorale’s projects can’t be read right now. What’s here may be out of date." : "",
        !elsewhere.error || [403, 404].includes(refused) || refusedElsewhere === 404 ? ""
          : refusedElsewhere === 403 ? "Access to your other projects was refused (403)."
          : "Your other projects can’t be read right now." + (theirs?.projects.length ? " What’s here may be out of date." : ""),
      ].filter(Boolean),
    };
  }, [chorale.data, chorale.error, elsewhere.data, elsewhere.error, refetch]);
}

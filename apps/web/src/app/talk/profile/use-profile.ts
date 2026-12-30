import { useQuery } from "@tanstack/react-query";
import { useSteady } from "../../live-adapter";
import { unattended } from "../delivery";
import { readTalk } from "../mac";

/** `profile` in scripts/phone/answers/react.js. It has `where` and `resume` together, or `kept` to say why not. */
export type SingerProfile = {
  address: string;
  name: string;
  face: string | null;
  status: string;
  app: string;
  stopped?: true;
  remote?: true;
  gender: string | null;
  pronouns: string | null;
  story: { about: string | null; keepsake: string | null; memories: string[] } | null;
  where?: string;
  resume?: { command: string | null; session: string; earlier: string[] };
  kept?: "unsure" | "private" | "elsewhere";
};

/** Followed while it is open, and forgotten on leaving. */
export const useProfile = (address: string) =>
  useSteady(useQuery({
    ...unattended,
    queryKey: ["talk-profile", address],
    queryFn: async ({ signal }) => (await readTalk(`agents/${encodeURIComponent(address)}/profile`, signal)) as SingerProfile,
    gcTime: 0,
    staleTime: 0,
    refetchInterval: 5000,
  }));

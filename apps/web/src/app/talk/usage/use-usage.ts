import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { unattended } from "../delivery";
import { readTalk } from "../mac";

/** One limit, as shared/choir/room/usage/limits.js keeps it. Times are in milliseconds. */
export type Limit = { name: string; used: number; resetsAt: number | null; minutes: number | null; at: number };
export type Plan = { name: string; limits: Limit[] };

const minute = 60000;

/** The Mac asks each program at most every five minutes, so this doesn't ask the Mac more often. */
export const useUsage = () =>
  useQuery({
    ...unattended,
    queryKey: ["talk-usage"],
    queryFn: async ({ signal }) => ((await readTalk("usage", signal, 20000)) as { plans: Plan[] }).plans,
    staleTime: 5 * minute,
    // Sooner after a failure, as that is often the phone waking up.
    refetchInterval: (query) => (query.state.status === "error" ? minute / 2 : 5 * minute),
  });

/** The time, a minute at a time, for words such as "5 min ago". */
export function useMinute() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const look = () => setNow(Date.now());
    const timer = setInterval(look, minute);
    document.addEventListener("visibilitychange", look);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", look);
    };
  }, []);
  return now;
}

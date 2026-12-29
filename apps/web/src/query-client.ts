import { MutationCache, QueryCache, QueryClient, type Query } from "@tanstack/react-query";
import { Refused } from "./app/live-adapter";

const refused = (error: unknown) => error instanceof Refused && error.status === 403;
const drop = (query: Query<any, any, any, any>) => query.setState({ data: undefined, dataUpdatedAt: 0 });

/** What is read in private and held between looks: the projects, their margins, the Green Room, who has gone home, the singers, usage and open conversations. */
const kept = ["projects", "margin", "room", "away", "talk-singers", "talk-usage", "talk"];

/** The one client for the page, and for the checks that draw a part of it. */
export function queryClient() {
  // Margins taken away by a refusal, to be asked for once the projects may be read again.
  const owed = new Set<Query<any, any, any, any>>();
  // Confirmation re-asks started by forget(), so their own 403s don't restart the wave.
  const checking = new WeakSet<Query<any, any, any, any>>();
  const checkAgain = (names: string[], queries: Iterable<Query<any, any, any, any>>) => {
    for (const query of queries)
      if (names.includes(String(query.queryKey[0])) && query.isActive()) checking.add(query);
  };
  /**
   * The grant covers everything, so a refusal met anywhere takes all of these away. `from` is what was refused, which
   * has its answer already. The rest are asked whether they may still be read, but only if they were held or on their
   * way. One already refused or re-asked for this refusal is left alone, or refusals would cascade across them.
   */
  function forget(from?: Query<any, any, any, any>, error?: Error) {
    if (from) owed.delete(from);
    const others = kept.flatMap((name) => client.getQueryCache().findAll({ queryKey: [name] })).filter((query) => query !== from);
    // Gone home asks only when opened or asked again, so it is put away rather than fetched again.
    const again = new Set(others.filter(({ queryKey, state }) => queryKey[0] !== "away" && (state.data !== undefined || state.fetchStatus !== "idle")));
    for (const query of others) {
      const away = query.queryKey[0] === "away";
      const had = query.state.data !== undefined || query.state.fetchStatus !== "idle";
      if (query.queryKey[0] === "margin" && again.has(query)) owed.add(query);
      // An answer from before the refusal must not land after it. Once the data is gone, asking again would only join it.
      void query.cancel({ silent: true });
      drop(query);
      // A silent cancel leaves it looking as if it were still being read, and a margin or away list may never be asked for again.
      query.setState(away && had && error !== undefined ? { fetchStatus: "idle", status: "error", error } : { fetchStatus: "idle" });
    }
    const immediate = ["room", "talk-singers", "talk-usage", "talk"];
    checkAgain(immediate, again);
    for (const name of immediate)
      void client.invalidateQueries({ queryKey: [name], predicate: (query) => again.has(query) });
    checkAgain(["projects"], again);
    void client.invalidateQueries({ queryKey: ["projects"], predicate: (query) => again.has(query) }).then(() => {
      // Only after the projects have answered. Asked together, each refusal would start the other over.
      if (!client.getQueryData(["projects", "chorale"])) return;
      const margins = new Set(owed);
      owed.clear();
      checkAgain(["margin"], margins);
      void client.invalidateQueries({ queryKey: ["margin"], predicate: (query) => margins.has(query) });
    });
  }
  const client = new QueryClient({
    // "always": the fixtures are local, so being offline must not pause them.
    defaultOptions: { queries: { networkMode: "always" }, mutations: { networkMode: "always" } },
    queryCache: new QueryCache({
      // Once access is refused, what was read is forgotten. Left there, it would show again when the next look fails another way.
      onError(error, query) {
        const reasked = checking.delete(query);
        if (!refused(error)) return;
        drop(query);
        if (reasked) return;
        // The shelf kept elsewhere can be refused alone, and Chorale's own then stay.
        if (query.queryKey[0] !== "projects" || query.queryKey[1] === "chorale") forget(query, error);
      },
      onSuccess(_data, query) {
        checking.delete(query);
      },
    }),
    mutationCache: new MutationCache({ onError: (error) => void (refused(error) && forget(undefined, error)) }),
  });
  return client;
}

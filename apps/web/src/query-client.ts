import { MutationCache, QueryCache, QueryClient, type Query } from "@tanstack/react-query";
import { Refused } from "./app/live-adapter";

const refused = (error: unknown) => error instanceof Refused && error.status === 403;
const drop = (query: Query<any, any, any, any>) => query.setState({ data: undefined, dataUpdatedAt: 0 });

/** What is read in private and held between looks: the projects, their margins, the Green Room and who has gone home. */
const kept = ["projects", "margin", "room", "away"];

/** The one client for the page, and for the checks that draw a part of it. */
export function queryClient() {
  // Margins taken away by a refusal, to be asked for once the projects may be read again.
  const owed = new Set<Query<any, any, any, any>>();
  /**
   * The grant covers everything, so a refusal met anywhere takes all of these away. `from` is what was refused, which
   * has its answer already. The rest are asked whether they may still be read, but only if they were held or on their
   * way. One already refused is left alone, or two refusals would set each other off for ever.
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
    void client.invalidateQueries({ queryKey: ["room"], predicate: (query) => again.has(query) });
    void client.invalidateQueries({ queryKey: ["projects"], predicate: (query) => again.has(query) }).then(() => {
      // Only after the projects have answered. Asked together, each refusal would start the other over.
      if (!client.getQueryData(["projects", "chorale"])) return;
      const margins = new Set(owed);
      owed.clear();
      void client.invalidateQueries({ queryKey: ["margin"], predicate: (query) => margins.has(query) });
    });
  }
  const client = new QueryClient({
    // "always": the fixtures are local, so being offline must not pause them.
    defaultOptions: { queries: { networkMode: "always" }, mutations: { networkMode: "always" } },
    queryCache: new QueryCache({
      // Once access is refused, what was read is forgotten. Left there, it would show again when the next look fails another way.
      onError(error, query) {
        if (!refused(error)) return;
        drop(query);
        // The shelf kept elsewhere can be refused alone, and Chorale's own then stay.
        if (query.queryKey[0] !== "projects" || query.queryKey[1] === "chorale") forget(query, error);
      },
    }),
    mutationCache: new MutationCache({ onError: (error) => void (refused(error) && forget(undefined, error)) }),
  });
  return client;
}

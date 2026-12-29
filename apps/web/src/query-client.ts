import { QueryCache, QueryClient } from "@tanstack/react-query";
import { Refused } from "./app/live-adapter";

/** The one client for the page, and for the checks that draw a part of it. */
export const queryClient = () =>
  new QueryClient({
    // "always": the fixtures are local, so being offline must not pause them.
    defaultOptions: { queries: { networkMode: "always" }, mutations: { networkMode: "always" } },
    queryCache: new QueryCache({
      // Once access is refused, what was read is forgotten. Left there, it would show again when the next look fails another way.
      onError(error, query) {
        if (error instanceof Refused && error.status === 403) query.setState({ data: undefined, dataUpdatedAt: 0 });
      },
    }),
  });

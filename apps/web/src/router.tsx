import { QueryClientProvider } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { shut } from "./app/page/me/edits";
import { followAlerts } from "./app/page/alerts/taps";
import { queryClient } from "./query-client";
import { routeTree } from "./routeTree.gen";

export function getRouter() {
  const client = queryClient(() => shut(true));
  const router = createRouter({
    routeTree,
    basepath: import.meta.env.BASE_URL,
    Wrap: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
  if (typeof window !== "undefined") followAlerts(router, client);
  return router;
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}

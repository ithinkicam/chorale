// The page check-stage.mjs opens: the room and somewhere else to go and come back from.
import { QueryClientProvider } from "@tanstack/react-query";
import { createRootRoute, createRoute, createRouter, Link, Outlet, RouterProvider } from "@tanstack/react-router";
import { createRoot } from "react-dom/client";
import "../../style.css";
import { queryClient } from "../../query-client";
import { Room } from "./room";

const top = createRootRoute({ component: Outlet });
const routeTree = top.addChildren([
  createRoute({ getParentRoute: () => top, path: "/", component: () => <main><h1>Elsewhere</h1><Link to="/room">Green Room</Link></main> }),
  createRoute({ getParentRoute: () => top, path: "/room", component: Room }),
]);
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={queryClient()}>
    <RouterProvider router={createRouter({ routeTree, basepath: "/chorale/react/" })} />
  </QueryClientProvider>,
);

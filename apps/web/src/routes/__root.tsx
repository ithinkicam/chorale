import { HeadContent, Outlet, Scripts, createRootRoute } from "@tanstack/react-router";
import type { ReactNode } from "react";
import style from "../style.css?url";

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content" },
      { title: "Chorale" },
      { name: "theme-color", content: "#100e24" },
    ],
    links: [
      { rel: "stylesheet", href: style },
      ...(import.meta.env.BASE_URL.startsWith("/chorale/") ? [
        { rel: "manifest", href: "/chorale/manifest.webmanifest" },
        { rel: "icon", href: "/chorale/icon-48.png" },
        { rel: "apple-touch-icon", href: "/chorale/icon-180.png" },
      ] : []),
    ],
  }),
  component: Outlet,
  shellComponent: Shell,
  notFoundComponent: () => <p className="p-4">There’s nothing at this address.</p>,
});

function Shell({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className="dark">
      <head>
        <HeadContent />
      </head>
      <body>
        <div aria-hidden="true" className="status-edge" />
        {children}
        <Scripts />
      </body>
    </html>
  );
}

// The page check-profile.mjs opens: one part at a time, at a chosen text size.
import { QueryClientProvider } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import "../../../style.css";
import { themes } from "../../../../../../shared/choir/themes.js";
import { queryClient } from "../../../query-client";
import { Refused } from "../../live-adapter";
import { Usage } from "../usage";
import { Profile } from "./index";

const asked = new URLSearchParams(location.search);
const root = document.documentElement;
for (const [role, color] of Object.entries(themes.Midnight)) root.style.setProperty(`--c-${role}`, color);
root.style.fontSize = asked.get("size") + "px";
document.body.style.overflow = "auto";

function Opened() {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return <Profile address="t9" heading={heading} />;
}

const client = queryClient();
// Something else on the page meets the refusal first.
Object.assign(window, { refuseElsewhere: () => void client.fetchQuery({ queryKey: ["elsewhere"], retry: false, queryFn: () => Promise.reject(new Refused(403)) }).catch(() => {}) });

createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}>
    <main>{asked.get("part") === "profile" ? <Opened /> : <><h1>Chorale</h1><Usage /></>}</main>
  </QueryClientProvider>,
);

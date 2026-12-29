import { createFileRoute, redirect } from "@tanstack/react-router";
import { Reading, Talking } from "../app/live";
import { liveAvailable } from "../app/live-adapter";

export const Route = createFileRoute("/")({
  // Every name is always given a value, because the router adds back whatever a check leaves out.
  validateSearch: (search: Record<string, unknown>): { live?: true; talk?: true; agent?: string; profile?: true; links?: string } => {
    // To read only, with nothing loaded that can send. It wins over anything else an address names.
    const live = search.live === true || undefined;
    // Whose conversation or profile is open. Only the Mac knows who is there, so the shape is all that's checked.
    const agent = !live && typeof search.agent === "string" && /^(?:[\w.-]+\/)?t[0-9a-z]+$/.test(search.agent) ? search.agent : undefined;
    return {
      live, agent,
      // Older links ask for this page by name. It is what opens anyway.
      talk: undefined,
      // Whose links to show, or nothing for everyone's.
      links: !live && !agent && typeof search.links === "string" ? search.links.slice(0, 200) : undefined,
      profile: (!!agent && search.profile === true) || undefined,
    };
  },
  // Without a Mac beside it, as while developing, there is only the preview.
  beforeLoad: () => {
    if (!liveAvailable) throw redirect({ to: "/preview", replace: true });
  },
  component: Page,
});

function Page() {
  const { live } = Route.useSearch();
  const navigate = Route.useNavigate();
  return live ? <Reading onLeave={() => navigate({ search: {} })} /> : <Talking />;
}

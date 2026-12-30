import { createFileRoute } from "@tanstack/react-router";
import { besideMac } from "../app/page/beside-mac";
import { useAlertTaps } from "../app/page/alerts/taps";
import { Reading, Talking } from "../app/live";

export const Route = createFileRoute("/")({
  // Every name is always given a value, because the router adds back whatever a check leaves out.
  validateSearch: (search: Record<string, unknown>): { live?: true; talk?: true; agent?: string; profile?: true; links?: string; june?: true; view?: string } => {
    // To read only, with nothing loaded that can send. It wins over anything else an address names.
    const live = search.live === true || undefined;
    // Whose conversation or profile is open. Only the Mac knows who is there, so the shape is all that's checked.
    const agent = !live && typeof search.agent === "string" && /^(?:[\w.-]+\/)?t[0-9a-z]+$/.test(search.agent) ? search.agent : undefined;
    // An alert's own address, which the phone page shares. June's names nobody, as only the Mac knows where June is.
    const june = (!live && !search.agent && (search.june === true || search.view === "live" || search.view === "profile")) || undefined;
    return {
      live, agent,
      // Older links ask for this page by name. It is what opens anyway.
      talk: undefined,
      june,
      view: undefined,
      // Whose links to show, or nothing for everyone's.
      links: !live && !agent && typeof search.links === "string" ? search.links.slice(0, 200) : undefined,
      profile: (!!(agent || june) && (search.profile === true || search.view === "profile")) || undefined,
    };
  },
  beforeLoad: besideMac,
  component: Page,
});

function Page() {
  const { live } = Route.useSearch(), taps = useAlertTaps();
  const navigate = Route.useNavigate();
  return live ? <Reading onLeave={() => navigate({ search: {} })} /> : <Talking key={taps} />;
}

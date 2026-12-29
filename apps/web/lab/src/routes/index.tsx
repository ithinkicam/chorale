import { createFileRoute } from "@tanstack/react-router";
import { views } from "../lab/fixtures";
import { Lab } from "../lab/lab";
import { Reading, Talking } from "../lab/live";
import { liveAvailable } from "../lab/live-adapter";

export const Route = createFileRoute("/")({
  // Only a view on the list can be named in the address. Anything else is dropped.
  // readonly rehearses a conversation that can't be written to.
  // Every name is always given a value, because the router adds back whatever a check leaves out.
  validateSearch: (search: Record<string, unknown>): { view?: string; readonly?: true; live?: true; talk?: true; agent?: string; profile?: true; links?: string } => {
    const live = (search.live === true && liveAvailable) || undefined;
    // Real conversations that can be sent to. Reading wins if an address names both.
    const talk = (search.talk === true && !live && liveAvailable) || undefined;
    // Whose conversation or profile is open. Only the Mac knows who is there, so the shape is all that's checked.
    const agent = talk && typeof search.agent === "string" && /^(?:[\w.-]+\/)?t[0-9a-z]+$/.test(search.agent) ? search.agent : undefined;
    return {
      live, talk, agent,
      // Whose links to show, or nothing for everyone's.
      links: talk && !agent && typeof search.links === "string" ? search.links.slice(0, 200) : undefined,
      profile: (!!agent && search.profile === true) || undefined,
      view: views.some(({ id }) => id === search.view) ? (search.view as string) : undefined,
      readonly: search.readonly === true || undefined,
    };
  },
  component: Page,
});

/** The invented demo, unless the reader has asked for real conversations, to read or to answer. */
function Page() {
  const { live, talk } = Route.useSearch();
  const navigate = Route.useNavigate();
  if (live) return <Reading onLeave={() => navigate({ search: {} })} />;
  return talk ? <Talking /> : <Lab />;
}

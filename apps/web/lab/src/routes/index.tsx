import { createFileRoute } from "@tanstack/react-router";
import { views } from "../lab/fixtures";
import { Lab } from "../lab/lab";
import { Live } from "../lab/live";
import { liveAvailable } from "../lab/live-adapter";

export const Route = createFileRoute("/")({
  // Only a view on the list can be named in the address. Anything else is dropped.
  // readonly rehearses a conversation that can't be written to.
  validateSearch: (search: Record<string, unknown>): { view?: string; readonly?: true; live?: true; talk?: true } => ({
    ...(search.live === true && liveAvailable ? { live: true as const } : {}),
    // Real conversations that can be sent to. Reading wins if an address names both.
    ...(search.talk === true && search.live !== true && liveAvailable ? { talk: true as const } : {}),
    ...(views.some(({ id }) => id === search.view) ? { view: search.view as string } : {}),
    ...(search.readonly === true ? { readonly: true as const } : {}),
  }),
  component: Page,
});

/** The invented demo, unless the reader has asked for real conversations, to read or to answer. */
function Page() {
  const { live, talk } = Route.useSearch();
  const navigate = Route.useNavigate();
  return live || talk ? <Live talking={!live} onLeave={() => navigate({ search: {} })} /> : <Lab />;
}

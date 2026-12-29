import { createFileRoute } from "@tanstack/react-router";
import { Preview } from "../app/preview/preview";

/** An invented conversation, to try things on without a Mac. Nothing else loads it. */
export const Route = createFileRoute("/preview")({
  // This check loads with every page, so the list of invented views stays out of it. The preview opens only what is on its list.
  // readonly rehearses a conversation that can't be written to.
  validateSearch: (search: Record<string, unknown>): { view?: string; readonly?: true } => ({
    view: typeof search.view === "string" && /^[a-z-]{1,40}$/.test(search.view) ? search.view : undefined,
    readonly: search.readonly === true || undefined,
  }),
  head: () => ({ meta: [{ title: "Chorale preview" }] }),
  component: Preview,
});

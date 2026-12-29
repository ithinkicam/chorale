import { createFileRoute } from "@tanstack/react-router";
import { besideMac } from "../app/page/beside-mac";
import { Projects } from "../app/projects/projects";

export const Route = createFileRoute("/projects")({
  // Only the Mac knows which projects there are, so the shape is all that's checked.
  validateSearch: (search: Record<string, unknown>): { project?: string } => ({
    project: typeof search.project === "string" && /^[a-z0-9][a-z0-9-]{0,63}$/.test(search.project) ? search.project : undefined,
  }),
  beforeLoad: besideMac,
  head: () => ({ meta: [{ title: "Projects · Chorale" }] }),
  component: Projects,
});

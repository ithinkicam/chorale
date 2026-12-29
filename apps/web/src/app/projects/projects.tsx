import { useLayoutEffect, useRef, useState } from "react";
import { getRouteApi, useRouter, useRouterState } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { Page, usePage } from "../page/page";
import { KeepPlace, useCalm } from "./keep-place";
import { Pocket } from "./pocket";
import { ProjectPage } from "./project";
import { cardIn, ShelfList, unfold } from "./shelf";
import { useShelf, type Project, type Shelf } from "./use-projects";

const route = getRouteApi("/projects");

// Where each visit was left, by its place in the browser's history, and the project last opened from the shelf.
const places = new Map<string, number>();
let opened: string | undefined;

// Only once the shelves have answered. A refusal that passes mustn't close what she has open.
const lost = (was: Shelf, { projects, settled }: Shelf) => settled && was.projects.some(({ id }) => !projects.some((one) => one.id === id));

/** The shelf or one project, with the thoughts that belong to it. */
function View({ shelf, project, visit, arrived }: { shelf: Shelf; project?: Project; visit: string; arrived: boolean }) {
  const box = useRef<HTMLDivElement>(null), thought = useRef<HTMLTextAreaElement>(null);
  const restored = useRef(false), ready = !!project || shelf.settled;
  // If she has moved before everything is here, she stays where she went.
  const keep = () => {
    if (!restored.current && !box.current!.scrollTop) return;
    restored.current = true;
    places.set(visit, box.current!.scrollTop);
  };
  useLayoutEffect(() => {
    if (!ready || restored.current) return;
    restored.current = true;
    const at = places.get(visit), card = !project && opened !== undefined && cardIn(box.current!, opened);
    if (at) box.current!.scrollTop = at;
    if (card) card.focus({ preventScroll: at !== undefined });
    opened = project?.id;
  }, [ready, visit, project]);
  // Anything pressed may lead away, and a scroll just before may not have been heard yet.
  useLayoutEffect(() => {
    document.addEventListener("click", keep, true);
    return () => document.removeEventListener("click", keep, true);
  });
  return (
    <div ref={box} onScroll={keep} className="min-h-0 flex-1 overflow-y-auto [overflow-anchor:none]">
      <KeepPlace of={shelf} box={box}>
        <div className="flex flex-col gap-6 px-4 pt-4 pb-12">
          <Button variant="outline" className="h-auto min-h-[44px] self-start max-w-full whitespace-normal" onClick={() => thought.current?.focus()}>Catch a thought</Button>
          {project ? <ProjectPage project={project} sketches={shelf.sketches} arrived={arrived} /> : <ShelfList shelf={shelf} />}
          <Pocket id={project?.id} box={thought} />
        </div>
      </KeepPlace>
    </div>
  );
}

/** Where each project stopped, and one at a time to read, talk about and leave a note with. */
export function Projects() {
  const { project: id } = route.useSearch();
  const navigate = route.useNavigate(), router = useRouter();
  const { state } = useRouterState({ select: ({ location }) => location });
  const page = usePage(), heading = useRef<HTMLHeadingElement>(null);
  const shelf = useCalm(useShelf(), lost);
  const [writing, setWriting] = useState(false);
  const project = id === undefined ? undefined : shelf.projects.find((one) => one.id === id);
  // It may still be on its way, from either shelf.
  const waiting = id !== undefined && !project && !shelf.settled;
  if (project && opened !== project.id) unfold(project);
  const visit = state.__TSR_key ?? "", away = !!project || waiting;
  function back() {
    if (state.from === "Projects" && router.history.canGoBack()) router.history.back();
    else void navigate({ search: {}, replace: true });
  }
  return (
    <Page page={page} at="projects" writing={writing} title={away ? undefined : "Projects"} heading={away ? undefined : heading} back={away ? { name: "Projects", go: back } : undefined}>
      <div className="contents" onFocus={({ target }) => setWriting(target instanceof HTMLTextAreaElement)} onBlur={() => setWriting(false)}>
        {waiting ? <p className="p-4">Opening this one…</p> : <View key={visit + (project?.id ?? "")} shelf={shelf} project={project} visit={visit} arrived={state.__TSR_index > 0} />}
      </div>
    </Page>
  );
}

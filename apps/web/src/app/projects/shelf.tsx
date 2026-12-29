import { useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { projectGroups, questInfo, suggestions } from "../../../../../return/page/quests.js";
import { states } from "../../../../../return/page/shelf.js";
import { isNew } from "../../../../../return/page/told.js";
import { Picture } from "./picture";
import type { Project, Shelf } from "./use-projects";

export type Info = { group: string; label: string; line?: string; lead?: string; blocker?: string; workaround?: string; sketches?: string[]; archive?: string[] };
export const infoOf = (project: Project) => questInfo(project) as Info;

/** Where a project is, with its mark left out of what is read aloud. */
export function Label({ project }: { project: Project }) {
  const { label, blocker } = infoOf(project);
  if (!label) return null;
  const mark = /^[◉◐◷×✓] /.exec(label)?.[0] ?? "";
  return <span className={blocker ? "text-(--c-waiting)" : project.state === "done" ? "text-(--c-action)" : "text-accent"}>{mark && <span aria-hidden="true">{mark}</span>}{label.slice(mark.length)}</span>;
}

// Kept while a project or another page is open.
const folds = new Map<string, boolean>();
const upNext = "chorale-up-next";
function saved(name: string) {
  try {
    return localStorage.getItem(name);
  } catch {
    return null;
  }
}

function Fold({ name, usually, says, onFold, children }: { name: string; usually: boolean; says?: ReactNode; onFold?: (open: boolean) => void; children: ReactNode }) {
  const [open, setOpen] = useState(folds.get(name) ?? usually);
  return (
    <details open={open} onToggle={({ currentTarget }) => {
      if (currentTarget.open === open) return;
      setOpen(currentTarget.open);
      folds.set(name, currentTarget.open);
      onFold?.(currentTarget.open);
    }}>
      <summary className="min-h-[48px] cursor-pointer rounded-lg bg-card p-3 font-semibold text-accent">{name}{says}</summary>
      {children}
    </details>
  );
}

const cardId = (id: string) => "card " + id;
/** Opens the group around a project's card, so coming back can return to it. */
export function unfold(project: Project) {
  const { group } = infoOf(project);
  if (group) folds.set(group, true);
  else if (["done", "let go"].includes(project.state ?? "")) folds.set(titled(project.state!), true);
}
const titled = (state: string) => state[0].toUpperCase() + state.slice(1);
export const cardIn = (root: HTMLElement, id: string) => root.querySelector<HTMLElement>(`[data-card="${CSS.escape(cardId(id))}"]`);

function Cards({ projects }: { projects: Project[] }) {
  return (
    <ul>
      {projects.map((project) => {
        const { line } = infoOf(project);
        return (
          <li key={project.id}>
            <Link to="/projects" search={{ project: project.id }} state={{ from: "Projects" }} data-card={cardId(project.id)}
              className="flex min-h-[48px] flex-wrap items-center gap-x-3 gap-y-1 border-b border-border py-3 hover:bg-card">
              <Picture id={project.id} title={project.title} />
              <span className="flex min-w-0 flex-1 basis-[8em] flex-col gap-1 wrap-anywhere">
                <strong className="font-semibold">{project.title}</strong>
                <Label project={project} />
                {line && <span className="text-muted-foreground">{line}</span>}
                {isNew(project) && <span className="font-semibold text-accent">Something new here</span>}
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

export function ShelfList({ shelf }: { shelf: Shelf }) {
  const { projects, troubles, settled, closed, retry } = shelf;
  const groups = projectGroups(projects) as Map<string, Project[]>;
  const next = suggestions(projects) as { id: string; text: string; lead?: string }[];
  // Projects from elsewhere can come before anyone has chosen a group for them.
  const loose = (state?: string) => projects.filter((one) => !infoOf(one).group && one.state === state);
  return (
    <div className="flex flex-col gap-3">
      {closed && <div className="flex flex-col items-start gap-3"><p role="alert">{closed}</p>{retry && <Button className="h-auto min-h-[44px]" onClick={retry}>Try again</Button>}</div>}
      {!!next.length && (
        <Fold name="Up next" usually={saved(upNext) !== "closed"} onFold={(open) => {
          try {
            localStorage.setItem(upNext, open ? "open" : "closed");
          } catch {}
        }}>
          <ol className="list-decimal pl-[1.6em]">
            {next.map(({ id, text, lead }) => (
              <li key={id}>
                <Link to="/projects" search={{ project: id }} state={{ from: "Projects" }} className="flex min-h-[48px] flex-wrap items-center justify-between gap-x-2 py-1 hover:bg-card">{text}<span className="text-accent">{lead}</span></Link>
              </li>
            ))}
          </ol>
        </Fold>
      )}
      {[...groups].map(([group, items]) => (
        <Fold key={group} name={group} usually={group === "Chorale"} says={items.some(isNew) && " · New"}><Cards projects={items} /></Fold>
      ))}
      {!!loose().length && <Cards projects={loose()} />}
      {(states as string[]).map((state) => {
        const items = loose(state);
        if (!items.length) return null;
        if (["done", "let go"].includes(state))
          return <Fold key={state} name={titled(state)} usually={false} says={items.some(isNew) && ", with something new"}><Cards projects={items} /></Fold>;
        return <section key={state}><h2 className="font-semibold text-accent">{titled(state)}</h2><Cards projects={items} /></section>;
      })}
      {!settled && <p>Opening the shelf…</p>}
      {settled && !projects.length && !closed && <p>Nothing is on the shelf yet.</p>}
      {troubles.map((words) => <p key={words} role="status" className="text-muted-foreground">{words}</p>)}
    </div>
  );
}

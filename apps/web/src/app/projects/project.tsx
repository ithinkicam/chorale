import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { dayOf } from "../../../../../return/page/shelf.js";
import { told } from "../../../../../return/page/told.js";
import { Leaving, phonePage } from "../page/leaving";
import { Files } from "../reader/files";
import type { Step } from "../reader/read";
import { FileName, MessageBody } from "../talk/markdown";
import { Margin } from "./margin";
import { Picture } from "./picture";
import { infoOf, Label } from "./shelf";
import { TalkAbout } from "./talk-about";
import type { Project } from "./use-projects";

type OpenFile = (path: string) => void;
const Part = ({ title, warn, children }: { title: string; warn?: boolean; children: ReactNode }) => (
  <section className="flex flex-col gap-2"><h2 className={`font-semibold ${warn ? "text-(--c-waiting)" : "text-accent"}`}>{title}</h2>{children}</section>
);
const Quiet = ({ children }: { children: ReactNode }) => <p className="text-muted-foreground">{children}</p>;
const summary = "min-h-[48px] cursor-pointer py-2 text-accent";

/** The parts of the notes that lead back in, folded until they are wanted. */
function WayBack({ project: { returnLabel, passages }, onOpenFile }: { project: Project; onOpenFile: OpenFile }) {
  const [open, setOpen] = useState(false);
  const first = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (open) first.current?.focus({ preventScroll: true });
  }, [open]);
  if (!returnLabel.trim() || !passages.length) return <Quiet>No way back was written down.</Quiet>;
  return <>
    <Button className="h-auto min-h-[48px] self-start text-left max-w-full whitespace-normal" aria-expanded={open} aria-controls="way" onClick={() => setOpen(!open)}>{open ? "Close the note" : returnLabel}</Button>
    <div id="way" hidden={!open} className="mt-2 flex flex-col gap-6 not-[[hidden]]:flex [[hidden]]:hidden">
      {passages.map(({ note, heading, path, blocks }, i) => (
        <section key={i} className="flex flex-col gap-3 border-l-4 border-accent pl-3">
          <h3 ref={i ? undefined : first} tabIndex={-1} className="font-semibold">{heading || note}</h3>
          {blocks.map(({ text, items }, j) => text ? <div key={j}><MessageBody isUser text={text} onOpenFile={onOpenFile} /></div>
            : <ul key={j} className="flex list-disc flex-col gap-2 pl-[1.2em]">{items?.map((item, k) => <li key={k}><MessageBody isUser text={item} onOpenFile={onOpenFile} /></li>)}</ul>)}
          <p className="chorale-md text-muted-foreground">From {heading && note !== path && `“${note}”, `}<FileName path={path} onOpenFile={onOpenFile} />. Any code or tables are left out.</p>
        </section>
      ))}
    </div>
  </>;
}

export function ProjectPage({ project, sketches, arrived }: { project: Project; sketches: Record<string, string>; arrived: boolean }) {
  const { id, title, stopped, changed, updated, ideas, source } = project;
  const info = infoOf(project), day = dayOf(updated);
  const heading = useRef<HTMLHeadingElement>(null);
  const [file, setFile] = useState<Step | null>(null);
  const openFile = useCallback((path: string) => setFile({ project: id, path }), [id]);
  useEffect(() => told(project), [project]);
  useEffect(() => {
    if (arrived && (!document.activeElement || document.activeElement === document.body)) heading.current?.focus({ preventScroll: true });
  }, [arrived]);
  useEffect(() => {
    const mine = title + " · Chorale";
    document.title = mine;
    // Another page may have named itself already.
    return () => void (document.title === mine && (document.title = "Projects · Chorale"));
  }, [title]);
  const words = (text: string) => <div><MessageBody isUser text={text} onOpenFile={openFile} /></div>;
  return (
    <article className="flex flex-col gap-6 wrap-anywhere">
      <div className="flex flex-wrap items-center gap-4">
        <Picture id={id} title={title} />
        <div className="flex min-w-0 flex-1 basis-[10em] flex-col gap-1">
          <h1 ref={heading} tabIndex={-1} className="text-xl font-semibold">{title}</h1>
          <Quiet>{day ? "Last touched " + day.replace(/ (?=\d)/g, "\u00a0") : "No date was written down"}</Quiet>
          <Label project={project} />
        </div>
      </div>
      {info.blocker ? <>
        <Part title="What’s blocked" warn>{words(info.blocker)}</Part>
        <Part title="What works now">{words(info.workaround ?? "")}</Part>
      </> : <Part title="Where we stopped">{stopped.trim() ? words(stopped) : <Quiet>Nobody wrote down where this stopped.</Quiet>}</Part>}
      <Part title="What changed last">{changed.trim() ? words(changed) : <Quiet>Nobody wrote down any changes.</Quiet>}</Part>
      <section className="flex flex-col gap-2"><WayBack project={project} onOpenFile={openFile} /></section>
      <Button variant="outline" className="h-auto min-h-[44px] self-start" onClick={(event) => {
        // Safari doesn't focus a tapped button, so focus could not come back to it.
        event.currentTarget.focus();
        setFile({ project: id, list: title });
      }}>Read the files</Button>
      <Margin id={id} onOpenFile={openFile} />
      <TalkAbout project={project} lead={info.lead || project.lead} />
      {([["Playroom", info.sketches], ["Retired sketches", info.archive]] as const).map(([name, keys]) => keys && (
        <Part key={name} title={name}>
          {keys.map((key) => <Leaving key={key} to="the sketch" href={phonePage + "previews/" + key} className="inline-flex min-h-[44px] items-center self-start text-accent underline">{sketches[key] ?? key}</Leaving>)}
        </Part>
      ))}
      {!!ideas.length && <details><summary className={summary}>Loose thoughts, if you’re curious</summary><ul className="flex list-disc flex-col gap-2 pl-[1.2em]">{ideas.map((idea, i) => <li key={i}><MessageBody isUser text={idea} onOpenFile={openFile} /></li>)}</ul></details>}
      <details><summary className={summary}>Where this was written down</summary>{source.trim() ? words(source) : <Quiet>Nobody wrote down where this came from.</Quiet>}</details>
      {file && <Files start={file} onClose={() => setFile(null)} />}
    </article>
  );
}

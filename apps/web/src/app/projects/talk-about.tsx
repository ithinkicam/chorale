import { useState, type ReactNode } from "react";
import { useMutation } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { projectWords } from "../../../../../return/page/start.js";
import { askSingers, trouble, type Singer } from "../live-adapter";
import { Leaving, phonePage } from "../page/leaving";
import { statusOf, unattended } from "../talk/delivery";
import { begin } from "../talk/talk";
import type { Project } from "./use-projects";

type Found = { singer: Singer } | { why: string; where?: { name: string; href: string } };
const choir = { name: "Open the phone page’s choir", href: phonePage + "?view=agents" };

/** The one running singer who has this name now. A project keeps only a name, so any doubt about whose it is opens nobody. */
async function find(name: string): Promise<Found> {
  let singers: Singer[];
  try {
    singers = (await askSingers(new AbortController().signal)).agents;
  } catch (error) {
    // A refusal isn't about this singer. It takes the project away.
    if (statusOf(error) === 403) throw error;
    return { why: trouble(error as Error).replace(" Trying again.", "") + " Nobody was opened. You can try again." };
  }
  const isJune = name === "June";
  const found = singers.filter((singer) => singer.name === name && (!isJune || singer.june));
  if (found.length > 1) return { why: `More than one singer is called ${name} right now, so nobody was opened.`, where: choir };
  const [singer] = found;
  if (!singer) return { why: `${name} isn’t running right now. The phone page says whether they can be called back.`, where: choir };
  if (singer.remote) return { why: `${name} runs on another Mac, so use Herdr’s Terminal there.` };
  // A terminal can be given any name. Only a singer the Mac knows has a face.
  if (!isJune && !singer.face) return { why: `A terminal is called ${name}, but the Mac can’t say it’s the same singer. Nobody was opened.`, where: choir };
  return { singer };
}

function Copy({ words, children }: { words: string; children: ReactNode }) {
  const [said, setSaid] = useState("");
  return <>
    <Button variant="outline" className="h-auto min-h-[44px] self-start" onClick={() => void navigator.clipboard.writeText(words).then(() => setSaid("Copied."), () => setSaid("This browser wouldn’t copy it. You can select the words above."))}>{children}</Button>
    <p role="status" className="empty:hidden">{said}</p>
  </>;
}

/** Opens a conversation about a project with a start in the message box. Cami sends it from there, and nothing goes by itself. */
export function TalkAbout({ project, lead }: { project: Project; lead?: string }) {
  const navigate = useNavigate();
  const words = projectWords(project), last = lead?.trim() ?? "";
  const names = [...new Set([last, "June"])].filter((name) => name && name !== "Cami");
  const [ready, setReady] = useState("");
  const look = useMutation({ ...unattended, mutationFn: find });
  const answer = look.data;
  const talkTo = (name: string) => (setReady(""), look.mutate(name, {
    // Only while this page is still open, so going elsewhere first opens nobody.
    onSuccess(found) {
      if (!("singer" in found)) return;
      const { address, name } = found.singer;
      // A slow answer never takes her away from words or a file she has begun since.
      if (document.activeElement instanceof HTMLTextAreaElement || document.querySelector("dialog[open]")) return setReady(name);
      begin(address, { name, text: words });
      void navigate({ to: "/", search: { agent: address }, state: { from: "The project" } });
    },
  }));
  return (
    <section className="flex flex-col gap-3">
      <h2 className="font-semibold text-accent">Talk about this</h2>
      <p>{names.length > 1 && `${last} worked on this last. `}This opens a conversation with a start you can change. Nothing goes until you send it.</p>
      <div className="flex flex-wrap gap-3">
        {names.map((name, i) => <Button key={name} variant={i ? "outline" : "default"} className="h-auto min-h-[44px] max-w-full whitespace-normal" onClick={(event) => {
          // Not every browser moves focus to a pressed button, and a box that kept it would look like one in use.
          event.currentTarget.focus();
          if (!look.isPending) talkTo(name);
        }}>Talk to {name}</Button>)}
      </div>
      <p role="status" className="empty:hidden">{look.isPending ? `Looking for ${look.variables}…` : ready ? `${ready} is here. Press “Talk to ${ready}” again when you’re ready.` : answer && "why" in answer ? answer.why : ""}</p>
      {!look.isPending && answer && "where" in answer && answer.where && <Leaving to="the phone page" href={answer.where.href} className="inline-flex min-h-[44px] items-center self-start text-accent underline">{answer.where.name}</Leaving>}
      <details>
        <summary className="min-h-[48px] cursor-pointer py-2 text-accent">See the start</summary>
        <div className="flex flex-col gap-3">
          <p className="wrap-anywhere whitespace-pre-wrap">{words.trim()}</p>
          <Copy words={words.trim()}>Copy it</Copy>
        </div>
      </details>
    </section>
  );
}

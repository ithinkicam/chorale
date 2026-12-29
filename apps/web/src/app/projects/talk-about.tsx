import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { projectWords } from "../../../../../return/page/start.js";
import { Copy } from "../copy";
import { Leaving, phonePage } from "../page/leaving";
import { find } from "../talk/away/find";
import { WayBack } from "../talk/away/way-back";
import { unattended } from "../talk/delivery";
import { begin } from "../talk/talk";
import type { Project } from "./use-projects";

/** Opens a conversation about a project with a start in the message box. Cami sends it from there, and nothing goes by itself. */
export function TalkAbout({ project, lead }: { project: Project; lead?: string }) {
  const navigate = useNavigate();
  const words = projectWords(project), last = lead?.trim() ?? "";
  const names = [...new Set([last, "June"])].filter((name) => name && name !== "Cami");
  const [ready, setReady] = useState("");
  const look = useMutation({ ...unattended, mutationFn: find });
  const away = !look.isPending && look.data && "why" in look.data ? look.data : undefined;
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
      {/* Drawn anew for each look, so what was said about the last one is gone. */}
      <WayBack key={look.submittedAt} call={away?.call} command={away?.command} again={`Talk to ${look.variables}`}>
        {look.isPending ? `Looking for ${look.variables}…` : ready ? `${ready} is here. Press “Talk to ${ready}” again when you’re ready.` : away?.why}
      </WayBack>
      {away?.choir && <Leaving to="the phone page" href={phonePage + "?view=agents"} className="inline-flex min-h-[44px] items-center self-start text-accent underline">Open the phone page’s choir</Leaving>}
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

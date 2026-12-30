import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useRouter, useRouterState } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { Refused } from "../live-adapter";
import { Page, usePage } from "./page";
import { Story } from "../talk/profile/profile";
import { keepEdit, reopen, say, useEdits } from "./me/edits";
import { mostMemories, pictureUrl, pictures, sameWords, tooLong, type Edit, type Fields } from "./me/profile";
import { isStale, useMe, useSaveMe } from "./me/use-me";

const button = "h-auto min-h-[44px] whitespace-normal";
const why = (error: Error) =>
  !(error instanceof Refused) || ![403, 404].includes(error.status) ? "Can’t read your profile from the Mac."
  : error.status === 403 ? "This device isn’t allowed to open your profile."
  : "Your profile can’t be opened from here, because answering is switched off on the Mac.";

function Box({ label, value, onChange, lines }: { label: string; value: string; onChange: (value: string) => void; lines?: boolean }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="font-semibold">{label}</span>
      <textarea dir="auto" rows={lines ? 3 : 1} value={value}
        // Pasted line breaks become spaces where only one line is kept.
        onChange={({ target }) => onChange(lines ? target.value : target.value.replace(/[\r\n]+/g, " "))}
        className="field-sizing-content min-h-[44px] w-full resize-none rounded-lg border border-border bg-card px-3 py-2 text-base" />
    </label>
  );
}

function Pictures({ chosen, onChoose }: { chosen: Fields["picture"]; onChoose: (picture: Fields["picture"]) => void }) {
  return (
    <fieldset className="min-w-0">
      <legend className="mb-2 font-semibold">Picture</legend>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,9rem),1fr))] gap-2">
        {pictures.map(([name, words]) => (
          <label key={name} className="flex min-h-[44px] min-w-0 flex-wrap items-center gap-2 rounded-lg border border-border p-2 has-checked:border-accent has-checked:bg-card has-focus-visible:outline-2 has-focus-visible:outline-accent">
            <input type="radio" name="picture" value={name} checked={chosen === name} onChange={() => onChoose(name)} className="size-6 shrink-0 accent-(--c-action)" />
            <img alt="" className="pixel" src={pictureUrl(name)} width={48} height={48} />
            <span className="min-w-0 flex-1 basis-[6rem]">{words}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function Memories({ memories, onChange }: { memories: string[]; onChange: (memories: string[]) => void }) {
  const box = useRef<HTMLElement>(null), next = useRef("");
  // The new line, or the way to add another once one has gone.
  useLayoutEffect(() => {
    if (next.current) box.current!.querySelector<HTMLElement>(next.current)?.focus();
    next.current = "";
  }, [memories.length]);
  const change = (memories: string[], focus = "") => {
    next.current = focus;
    onChange(memories);
  };
  return (
    <section ref={box} aria-label="Memories" className="flex flex-col gap-3">
      <h2 className="font-semibold text-accent">Memories</h2>
      {memories.length < mostMemories
        ? <Button variant="outline" className={`${button} self-start`} onClick={() => change(["", ...memories], "textarea")}>Add a memory</Button>
        : <p className="text-muted-foreground">Up to {mostMemories} fit here. Remove one to add another.</p>}
      {memories.map((memory, i) => (
        <div key={i} className="flex flex-col gap-1">
          <Box label={`Memory ${i + 1}`} value={memory} onChange={(value) => change(memories.with(i, value))} />
          <Button variant="ghost" className={`${button} self-end`} aria-label={`Remove memory ${i + 1}`} onClick={() => change(memories.toSpliced(i, 1), "button")}>Remove</Button>
        </div>
      ))}
    </section>
  );
}

function Form({ edit, picture }: { edit: Edit; picture: Fields["picture"] }) {
  const { fields } = edit;
  const set = (part: Partial<Fields>) => keepEdit({ ...edit, fields: { ...fields, ...part } });
  return (
    <>
      <Pictures chosen={picture} onChoose={(picture) => set({ picture })} />
      <Box label="Pronouns" value={fields.pronouns} onChange={(pronouns) => set({ pronouns })} />
      <Box label="About" lines value={fields.about} onChange={(about) => set({ about })} />
      <Box label="Keepsake" value={fields.keepsake} onChange={(keepsake) => set({ keepsake })} />
      <Memories memories={fields.memories} onChange={(memories) => set({ memories })} />
      <p className="text-muted-foreground">Leave anything blank. This stays on your Mac, and singers aren’t sent it. Unsaved edits wait on this device.</p>
    </>
  );
}

const Words = ({ fields }: { fields: Fields }) => (
  <>
    <div className="text-center">
      <p className="text-2xl font-semibold">Cami</p>
      {fields.pronouns && <p dir="auto" className="wrap-anywhere text-muted-foreground">{fields.pronouns}</p>}
    </div>
    <div className="flex flex-col gap-4 wrap-anywhere"><Story story={fields} /></div>
  </>
);

/** Cami's own page: what she has written about herself, and the way to change it. */
export function Mine() {
  const page = usePage(), heading = useRef<HTMLHeadingElement>(null), top = useRef<HTMLDivElement>(null);
  const router = useRouter(), from = useRouterState({ select: ({ location }) => location.state.from });
  const { data: saved, error, looking, look } = useMe();
  const { edit, said, picture: worn, kept, shut } = useEdits();
  const { save, saving } = useSaveMe();
  const [leaving, setLeaving] = useState(false);
  const busy = useRef(saving);
  busy.current = saving;
  useEffect(() => {
    reopen();
    // She has seen what is said here, unless a save is still on its way.
    return () => void (busy.current || say(""));
  }, []);

  // A refusal takes every word off the screen. The edits stay on this device.
  const refused = shut || (error instanceof Refused && [403, 404].includes(error.status));
  const stale = isStale(edit, saved);
  const view = refused ? "refused" : !edit ? "reading" : stale ? "newer" : "editing";
  const asking = leaving && !!edit && !refused;
  // What was saved, a newer copy and the form each start at the top.
  useLayoutEffect(() => void (top.current!.scrollTop = 0), [view]);
  // What was pressed can go with its button. Then the keyboard goes on from the words.
  const last = useRef<Element | null>(null);
  useEffect(() => {
    if (document.activeElement === document.body && last.current && !last.current.isConnected) top.current?.focus({ preventScroll: true });
  }, [view, asking, saving]);

  const choices = `${view} ${asking}`;
  const [settled, setSettled] = useState(choices);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(choices), 700);
    return () => clearTimeout(timer);
  }, [choices]);

  function begin() {
    if (saved) keepEdit(saved);
  }
  function stop() {
    setLeaving(false);
    keepEdit(null);
  }
  function send(edit: Edit) {
    const over = tooLong(edit.fields);
    if (over) return say(over);
    save(edit);
  }
  function mineInstead() {
    if (!edit || !saved) return;
    const next = { ...edit, version: saved.version };
    keepEdit(next);
    send(next);
  }
  let actions: ReactNode;
  if (refused || (!edit && (error || !saved))) actions = error && <Button className={button} focusableWhenDisabled disabled={looking} onClick={look}>Try again</Button>;
  else if (!edit) actions = <Button className={button} onClick={begin}>Edit</Button>;
  else if (asking) actions = (
    <>
      <Button variant="outline" className={button} onClick={stop}>Discard edits</Button>
      <Button className={button} onClick={() => setLeaving(false)}>Keep editing</Button>
    </>
  );
  else if (stale) actions = (
    <>
      <Button variant="outline" className={button} onClick={() => setLeaving(true)}>Use the saved one</Button>
      <Button variant="outline" className={button} onClick={mineInstead}>Save mine instead</Button>
    </>
  );
  else actions = (
    <>
      <Button variant="outline" className={button} onClick={() => (saved && sameWords(edit.fields, saved.fields) ? stop() : setLeaving(true))}>Cancel</Button>
      <Button className={button} onClick={() => send(edit)}>Save</Button>
    </>
  );
  const notice = refused ? "" : asking ? "Discard your unsaved edits?" : said || (stale ? "There’s a newer copy. Which one stays?" : edit && !kept ? "This device couldn’t keep your edits, so save before you leave." : "");
  const picture = edit?.fields.picture ?? saved?.fields.picture ?? worn;
  const back = () => (from && router.history.canGoBack() ? router.history.back() : void router.navigate({ to: "/" }));

  return (
    <Page page={page} title="Your profile" heading={heading} back={{ name: from ?? "All singers", go: back }}>
      <div ref={top} tabIndex={0} role="region" aria-label="Your profile" inert={saving} onFocus={(event) => (last.current = event.target)}
        className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
        <p role="alert" className="empty:hidden">{error && why(error)}</p>
        {!saved && !error && !edit && <p>Asking the Mac…</p>}
        {!refused && (
          <>
            {stale && (
              <section aria-labelledby="newer" className="flex flex-col gap-3 rounded-lg border border-accent p-3">
                <h2 id="newer" className="font-semibold text-accent">Saved on another device</h2>
                <p>This is newer than the copy you started from. Your edits are below, and nothing has been replaced.</p>
                {edit!.fields.picture !== undefined && edit!.fields.picture !== saved!.fields.picture && <p>Picture: {pictures.find(([name]) => name === saved!.fields.picture)![1]}</p>}
                <Words fields={saved!.fields} />
              </section>
            )}
            <img alt="" className="pixel mx-auto shrink-0" src={pictureUrl(picture)} width={144} height={144} />
            {edit ? <Form edit={edit} picture={picture} /> : saved && <Words fields={saved.fields} />}
          </>
        )}
      </div>
      <footer className="shrink-0 border-t border-border p-2" onFocus={(event) => (last.current = event.target)}>
        <p role="status" className="px-1 pb-2 empty:hidden">{notice}</p>
        {/* Each set of buttons is its own, so a second press never lands on what took the first one's place. */}
        <div key={choices} inert={saving || ((stale || asking) && settled !== choices)} className="flex flex-wrap justify-end gap-2">{actions}</div>
      </footer>
    </Page>
  );
}

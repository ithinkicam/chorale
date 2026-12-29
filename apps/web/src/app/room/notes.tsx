import type { ReactNode } from "react";
import { answers, isCamiAuthor, since } from "../../../../../mobile/room/note.js";
import { camiPicture } from "../../../../../shared/choir/portraits.js";
import { portraitSvg } from "../../../../../shared/choir/svg.js";
import { Button } from "@/components/ui/button";
import { MessageScrollerItem } from "@/components/ui/message-scroller";
import { faceUrl } from "../face";
import { useLooks } from "../preferences/looks";
import { trimURL, webURL } from "../talk/markdown/links";
import { Portrait } from "../talk/roster/roster";
import type { Author, Note } from "./hall";
import { Reactions } from "./reactions";
import { stay } from "./write";

const action = "h-auto min-h-[44px] px-[12px] text-sm text-accent";
const link = "inline-block min-h-[44px] min-w-[44px] py-2 text-accent underline";
const Address = ({ href }: { href: string }) => <a className={link} href={href} target="_blank" rel="noopener noreferrer">{href}</a>;

// A label can't stand in for an address here, so only the address itself is a link.
const bare = /(?<![a-z0-9+-])https?:\/\/(?:(?!\]\()[^\s<>"`])+/gi;
function Text({ text }: { text: string }) {
  const parts: ReactNode[] = [];
  let done = 0;
  for (const match of text.matchAll(bare)) {
    const href = trimURL(match[0]);
    if (!webURL(href)) continue;
    parts.push(text.slice(done, match.index), <Address key={match.index} href={href} />);
    done = match.index + href.length;
  }
  return <p data-slot="words">{parts}{text.slice(done)}</p>;
}

/** The picture she chose for herself on the phone page. */
function camiFace() {
  let chosen: string | null = null;
  try {
    chosen = localStorage.getItem("choraleCamiPicture");
  } catch {}
  return `data:image/svg+xml,${encodeURIComponent(portraitSvg(camiPicture(chosen)))}`;
}

function Face({ author }: { author: Author }) {
  if (isCamiAuthor(author)) return <img alt="" className="pixel" src={camiFace()} width={48} height={48} />;
  return <Portrait name={author.name} face={author.face ?? null} />;
}

/** "Gable, answering Kit", which leads to that note when it is on the page. */
function Name({ note, here, onGo }: { note: Note; here: (id: string) => boolean; onGo: (id: string) => void }) {
  const other = answers(note);
  if (!other) return <strong>{note.author.name}</strong>;
  const words = "answering " + (other.name ?? "a note that’s gone"), id = other.id;
  return (
    <span className="min-w-0"><strong>{note.author.name}</strong>,{" "}
      {id && here(id) ? <button type="button" className="min-h-[44px] text-left text-accent underline" onClick={() => onGo(id)}>{words}</button> : words}
    </span>
  );
}

type Props = {
  note: Note; previous?: Note; picking: boolean; children: ReactNode;
  here: (id: string) => boolean; onGo: (id: string) => void; onAnswer: () => void; onPick: () => void;
};

/** One note. The face and name sit on the first of each author's run, and the rest carry the name for a screen reader. */
export function OneNote({ note, previous, picking, children, here, onGo, onAnswer, onPick }: Props) {
  const { author, expression } = note;
  const [looks] = useLooks();
  const leads = !previous || previous.author.key !== author.key || previous.expression !== expression || !!answers(note) || !!answers(previous);
  const hers = isCamiAuthor(author), kind = hers ? null : author.verified ? author.app : "not verified";
  return (
    // Always drawn: Safari guesses the height of a row that isn't, and the words jump as the guess is put right.
    <MessageScrollerItem messageId={note.id} className="[content-visibility:visible]">
      <article data-id={note.id} tabIndex={-1} aria-label={leads ? undefined : author.name} className={`flex flex-col gap-1 rounded-lg ${leads ? "pt-3" : ""}`}>
        {leads && (
          <div data-slot="by" className="flex flex-wrap items-center gap-x-2">
            <Face author={author} />
            <Name note={note} here={here} onGo={onGo} />
            {kind && <span className="text-sm text-muted-foreground">{kind}</span>}
            {/* Said in words too, unless she has turned that off and the picture shows it. */}
            {expression && <em data-slot="look" className={`text-sm text-accent ${looks || !faceUrl(author.face ?? null) ? "" : "sr-only"}`}>{expression}</em>}
          </div>
        )}
        <p className="text-sm text-muted-foreground">
          {[since(note.at), note.project && "project: " + note.project, note.to && "to " + note.to, note.id.slice(14, 20)].filter(Boolean).join(" · ")}
        </p>
        <Text text={note.text} />
        {note.links.map((one, i) => <p key={i} className="text-sm">{webURL(one) && !/\s/.test(one) ? <Address href={one} /> : one}</p>)}
        <Reactions note={note} />
        <div className="flex flex-wrap gap-2 pt-1">
          <Button variant="outline" className={action} aria-label={hers ? "Answer your note" : `Answer ${author.name}`} onPointerDown={stay} onClick={onAnswer}>Answer</Button>
          <Button variant="outline" className={action} data-slot="react" aria-expanded={picking} aria-label={hers ? "React to your note" : `React to ${author.name}’s note`} onPointerDown={stay} onClick={onPick}>React</Button>
        </div>
        {children}
      </article>
    </MessageScrollerItem>
  );
}

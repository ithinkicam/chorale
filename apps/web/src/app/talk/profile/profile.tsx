import type { ReactNode, RefObject } from "react";
import { faceUrl } from "../../face";
import { Refused, trouble } from "../../live-adapter";
import { Resume } from "./resume";
import { statusWord } from "./status";
import { useProfile, type SingerProfile } from "./use-profile";

const programs: Record<string, string> = { codex: "Codex", "claude-code": "Claude Code", antigravity: "Antigravity", opencode: "OpenCode", lyra: "Lyra" };

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2 border-t border-border pt-4">
      <h2 className="font-semibold text-accent">{title}</h2>
      {children}
    </section>
  );
}

/** Their own words, shown as written. A part they left blank isn't mentioned. */
export function Story({ story }: { story: Pick<NonNullable<SingerProfile["story"]>, "about" | "keepsake" | "memories"> }) {
  const { about, keepsake, memories } = story;
  return (
    <>
      {about && <p dir="auto" className="whitespace-pre-wrap">{about}</p>}
      {keepsake && <Part title="Keepsake"><p dir="auto">{keepsake}</p></Part>}
      {memories.length > 0 && (
        <Part title="Memories">
          <ul className="flex flex-col divide-y divide-border">
            {memories.map((memory, i) => <li key={i} dir="auto" className="py-2 first:pt-0">{memory}</li>)}
          </ul>
        </Part>
      )}
    </>
  );
}

function Details({ singer, lost }: { singer: SingerProfile; lost: boolean }) {
  const facts = [
    ["Grammatical gender", singer.gender],
    ["Program", programs[singer.app] ?? singer.app],
    ["Status", statusWord(singer)],
    ["Runs in", lost ? null : singer.where],
    ["Conversation", singer.remote && "Terminal only"],
  ];
  return (
    <Part title="Details">
      <dl className="flex flex-col gap-3">
        {facts.map(([term, value]) => value && (
          <div key={term}>
            <dt className="text-sm text-muted-foreground">{term}</dt>
            <dd dir="auto">{value}</dd>
          </div>
        ))}
      </dl>
    </Part>
  );
}

/** A singer's profile, to read. The heading stays the same element throughout, so focus put there is kept. */
export function Profile({ address, heading, children }: { address: string; heading: RefObject<HTMLHeadingElement | null>; children?: (singer: SingerProfile) => ReactNode }) {
  const { data, error } = useProfile(address);
  // A refusal or a departed singer takes the words off the screen. A dropped connection leaves them.
  const singer = error instanceof Refused && [403, 404].includes(error.status) ? undefined : data;
  const face = faceUrl(singer?.face ?? null);
  return (
    <article className="flex flex-col gap-4 p-4">
      {error && <p role="alert">{trouble(error)}</p>}
      <header className="flex flex-col items-center gap-2 text-center">
        {face && <img alt="" className="pixel" src={face} width={144} height={144} />}
        <h1 ref={heading} tabIndex={-1} dir="auto" className="max-w-full px-2 text-2xl font-semibold">{singer?.name ?? "Profile"}</h1>
        {singer?.pronouns && <p dir="auto" className="max-w-full text-muted-foreground">{singer.pronouns}</p>}
      </header>
      {!singer && !error && <p>Asking the Mac…</p>}
      {singer?.story && <Story story={singer.story} />}
      {singer && <Details singer={singer} lost={!!error} />}
      {singer && <Resume singer={singer} lost={!!error} Part={Part} />}
      {singer && children?.(singer)}
    </article>
  );
}

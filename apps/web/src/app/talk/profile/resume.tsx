import type { ReactNode } from "react";
import { Copy } from "../../copy";
import type { SingerProfile } from "./use-profile";

/** Why there is nothing to resume from here, in place of the details. */
const reasons = {
  unsure: "The Mac can’t tell right now which conversation is open here. The command will be here once it can.",
  private: "This conversation is private, so its details stay on the Mac.",
  elsewhere: "This conversation’s details can only be seen in its own terminal.",
  lost: "The Mac can’t be asked just now, so no command is shown.",
};

/**
 * How to pick this conversation up on the Mac. It is for later, since they are running now. `lost` is a Mac that has
 * stopped answering, when what was read may no longer be so.
 */
export function Resume({ singer: { name, resume, kept }, lost, Part }: { singer: SingerProfile; lost: boolean; Part: (props: { title: string; children: ReactNode }) => ReactNode }) {
  // A server from before this page knew of it says neither.
  if (!resume && !kept) return null;
  if (lost || !resume) return <Part title="Resume"><p>{reasons[lost ? "lost" : kept!] ?? reasons.unsure}</p></Part>;
  const { command, session, earlier } = resume;
  return (
    <>
      <Part title="Resume">
        {command ? <>
          <p>{name} is running now. Use this on the Mac only once their terminal has closed, or the same conversation will be open twice.</p>
          <code className="text-sm wrap-anywhere whitespace-pre-wrap">{command}</code>
          <Copy words={command}>Copy the command</Copy>
        </> : <p>There’s no command for this program.</p>}
        <dl>
          <dt className="text-sm text-muted-foreground">Session</dt>
          <dd className="text-sm wrap-anywhere">{session}</dd>
        </dl>
      </Part>
      {earlier.length > 0 && (
        <Part title="Earlier conversations">
          <ul className="flex flex-col gap-2">{earlier.map((id) => <li key={id} className="text-sm wrap-anywhere">{id}</li>)}</ul>
        </Part>
      )}
    </>
  );
}

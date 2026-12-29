// The shapes the phone server sends today, so fixtures can't drift into something it would never say.
// Source: read() in scripts/phone-source.js, and the agent list in scripts/phone/agents.js.

export type Turn = { id?: string; by: string; text: string; note?: true; stop?: true; images?: string[] };

export type ConversationRead = {
  name: string;
  app: string;
  address: string;
  turns: Turn[];
  status: "idle" | "working" | "blocked" | "done";
  draftKey: string | null;
  transcript: boolean;
  readOnly?: string;
  canSend: boolean;
};

/** What a send answers with once Herdr has taken the message. */
export type Sent = { turn?: number; landed?: string };

export type Agent = { name: string; face: string | null; app: string; address: string };

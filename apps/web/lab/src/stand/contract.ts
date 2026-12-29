// The shapes scripts/phone/answers/bookmarks.js answers with and accepts. The server decides who may see what.

/** A range of characters in one message's words, as mobile/place.js counts them, and those words. */
export type Passage = { start: number; end: number; text: string };
export type Kept = Passage & { id: string; at: number; source: string; choir: boolean };
/** Shared from another conversation. Nothing in it says whose, or where. */
export type Shared = { id: string; text: string; at: number };
export type Bookmarks = { bookmarks: Kept[]; elsewhere: Shared[]; private?: boolean; unread?: number };

export type Change = { add: Passage & { source: string; choir: boolean } } | { remove: string } | { takeDown: string };
export type Message = { by: string; text: string; note?: true };

/** The note a singer left, as the conversation read sends it. */
export type Left = { line: string; next: string; needs: string; suggests: string; at: number; progress: string };

/**
 * The way to one singer's bookmarks. `conversation` is the draft key last seen there, so the server can refuse
 * if the conversation has changed. A refusal is thrown as its status number, as on the phone.
 */
export type StandLink = {
  read: (conversation: string) => Promise<Bookmarks>;
  change: (conversation: string, change: Change) => Promise<Bookmarks>;
  /** The whole message a bookmark came from, when it is further back than the page goes. */
  message: (conversation: string, id: string) => Promise<Message>;
};

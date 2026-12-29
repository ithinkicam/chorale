// The seam where the phone server would go. It answers in the server's own shapes from invented lines.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ConversationRead, Sent, Turn } from "./contract";
import { arrivals, conversation, opening } from "./fixtures";

const stored = "chorale-preview-turns";
const key = ["conversation", conversation.address];
const isTurn = (turn: Turn) => typeof turn?.id === "string" && typeof turn.by === "string" && typeof turn.text === "string";

function turnsKept(): Turn[] {
  try {
    const added: unknown = JSON.parse(localStorage.getItem(stored) ?? "[]");
    if (Array.isArray(added) && added.every(isTurn)) return [...opening, ...added];
  } catch {
    // Storage can be blocked or hold something else. The rehearsal starts over.
  }
  return opening;
}

const readConversation = async (writable: boolean): Promise<ConversationRead> =>
  ({ ...conversation, turns: turnsKept(), canSend: writable, ...(writable ? {} : { readOnly: "Rehearsing a conversation that can’t be written to." }) });

function append(before: Turn[], by: string, text: string) {
  const turns: Turn[] = [...before, { id: String(before.length + 1), by, text }];
  try {
    localStorage.setItem(stored, JSON.stringify(turns.slice(opening.length)));
  } catch {
    // Without storage it lasts until the page closes.
  }
  return turns;
}

/**
 * The one call to the Mac: may this reader use Chorale? It returns no session data. The address is worked out
 * from the build's base, so it is the same with or without a trailing slash on the page.
 */
export function useMacAccess() {
  const base = import.meta.env.BASE_URL;
  return useQuery({
    queryKey: ["access"],
    enabled: base.startsWith("/chorale/"),
    staleTime: Infinity,
    retry: false,
    queryFn: async () => (await fetch(new URL("../check-access", new URL(base, location.origin)))).ok,
  }).data === true;
}

export function useConversation(writable: boolean) {
  const client = useQueryClient();
  const read = useQuery({ queryKey: [...key, writable], queryFn: () => readConversation(writable), staleTime: Infinity, gcTime: Infinity });
  const keep = (turns: Turn[]) => client.setQueryData<ConversationRead>([...key, writable], (now) => now && { ...now, turns });
  const turnsNow = () => client.getQueryData<ConversationRead>([...key, writable])?.turns ?? opening;
  const send = useMutation({
    scope: { id: "conversation" },
    mutationFn: async (text: string): Promise<Sent> => {
      keep(append(turnsNow(), "Cami", text));
      // Stands in for the moment Herdr takes to take the message.
      await new Promise((done) => setTimeout(done, 300));
      return { turn: 1 };
    },
  });
  /** The singer's next invented reply. Real ones arrive by polling. */
  const reply = () => {
    const before = turnsNow();
    const count = before.slice(opening.length).filter((turn) => turn.by !== "Cami").length;
    keep(append(before, conversation.name, arrivals[count % arrivals.length]));
  };
  return { read: read.data, send: send.mutateAsync, reply };
}

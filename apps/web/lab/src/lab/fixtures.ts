// Everything here is invented. No line comes from a real conversation.
import type { Agent, ConversationRead, Turn } from "./contract";

/** Faces are addressed the way the Mac addresses them: api/faces/<skin hair style flags>-<app>-<pose>-<robe>.svg */
export const agents: Agent[] = [
  { name: "Fern", face: "api/faces/251100-claude-working-603995.svg", app: "claude-code", address: "t1f" },
  { name: "Pip", face: "api/faces/130000-codex-idle-196549.svg", app: "codex", address: "t2p" },
];

export const opening: Turn[] = [
  { id: "1", by: "Cami", text: "Can we get the set list ready for the paper lantern concert?" },
  { id: "2", by: "Fern", text: "Yes. I have five songs pencilled in. The round about the river opens, because everybody can join it by the second time through." },
  { id: "3", by: "Fern", text: "The lullaby sits lower than I remembered. Pip is trying it a step up so the last line doesn’t disappear." },
  { id: "4", by: "Cami", text: "Keep the river one first. What closes?" },
  { id: "5", by: "Fern", text: "I’d close on the lantern song. It ends on one held note, and we can put the lights down while it fades. If the hall is noisy, the march is the safer ending." },
  { id: "6", by: "Cami", text: "Lantern song. Remind me about the stools." },
  { id: "7", by: "Fern", text: "Noted: two tall stools by the window, one short one for Pip, and somebody has to bring the blue blanket for the floor." },
  { id: "8", by: "Cami", text: "And the order for the middle three?" },
  { id: "9", by: "Fern", text: "Lullaby, march, then the silly one about the goose. The goose goes late so nobody is still laughing during the quiet songs." },
];

export const conversation: Omit<ConversationRead, "turns" | "canSend"> = {
  name: "Fern",
  app: "claude-code",
  address: "t1f",
  status: "idle",
  draftKey: "rehearsal",
  transcript: true,
};

export const arrivals = [
  "Pip says a step up works for the lullaby. The last line carries now.",
  "I moved the march one place earlier in my copy. Say if you want it back.",
  "The blue blanket turned up under the piano.",
];

export const views: { id: string; name: string; spec: unknown }[] = [
  {
    id: "set-list",
    name: "Set list",
    spec: {
      version: 1,
      by: "Fern",
      title: "Lantern concert, before you choose",
      blocks: [
        { type: "singer", name: "Fern", caption: "I made this for one decision. Close it when you’re done." },
        { type: "choice", label: "How should we end?", options: ["Lantern song, lights down", "The march"] },
        { type: "checklist", label: "Bring", items: ["Two tall stools", "One short stool", "Blue blanket"] },
        { type: "progress", label: "Songs learned", value: 80 },
      ],
    },
  },
  {
    id: "lullaby",
    name: "Lullaby check",
    spec: {
      version: 1,
      by: "Pip",
      title: "Lullaby, one step up",
      blocks: [
        { type: "singer", name: "Pip", caption: "Two questions, then back to practice." },
        { type: "text", text: "The new key keeps the last line out of the floor." },
        { type: "choice", label: "Keep it?", options: ["Keep the new key", "Go back"] },
      ],
    },
  },
  {
    id: "iphone",
    name: "iPhone checks",
    spec: {
      version: 1,
      by: "Fern",
      title: "Still to try on a real iPhone",
      blocks: [
        {
          type: "checklist",
          label: "Selecting words",
          items: [
            "Press and hold, then drag the handles within one message",
            "Tap the bookmark: exactly those words are kept",
            "A reply arrives while words are held: nothing moves",
          ],
        },
        {
          type: "checklist",
          label: "Keyboard up",
          items: [
            "The message box and Send stay above the keyboard",
            "At the end, the last line stays in sight",
            "Reading further up, your place stays put",
          ],
        },
      ],
    },
  },
  {
    id: "refused",
    name: "A refused view",
    spec: { version: 1, by: "Pip", title: "Trying something", blocks: [{ type: "iframe", src: "https://example.invalid" }] },
  },
];

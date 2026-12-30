export type RequestReason =
  | "question"
  | "auth"
  | "unsupported-kind"
  | "unreadable"
  | "partial-list"
  | "wrapped-choice"
  | "too-many-choices"
  | "text-below";

export type ApprovalRequest = {
  id: string;
  heading: string;
  text: string;
  cut: boolean;
  choices: string[];
  answered: boolean;
  reason?: RequestReason;
};

export type AnswerOutcome = "moved" | "next" | "waiting" | "spent" | "unknown";

export type UsageStop = {
  until: number | null;
};

export type ApprovalRequest = {
  id: string;
  heading: string;
  text: string;
  cut: boolean;
  choices: string[];
  answered: boolean;
};

export type AnswerOutcome = "moved" | "next" | "waiting" | "spent" | "unknown";

export type UsageStop = {
  until: number | null;
};

const words: Record<string, string> = { idle: "Idle", working: "Working", done: "Done", blocked: "Waiting", error: "Stopped" };

/** The phone page's word for how a singer is. */
export const statusWord = ({ status, stopped }: { status: string; stopped?: true }) => (stopped ? "Out of usage" : (words[status] ?? "Unknown"));

import { ChevronDownIcon } from "lucide-react";
import { Progress } from "@/components/ui/progress";
import { ageWords, leftWords, limitWords, near, over, paceWords, tightest } from "../../../../../../../shared/choir/room/usage/words.js";
import { Refused } from "../../live-adapter";
import { useMinute, useUsage, type Limit, type Plan } from "./use-usage";

const waiting = "text-(--c-waiting)";

function LimitRow({ limit, now }: { limit: Limit; now: number }) {
  const current = !over(limit, now), low = current && limit.used >= near, pace = paceWords(limit, now);
  return (
    <li className="flex flex-col gap-1 py-2">
      <b className="font-semibold">{limit.name}</b>
      <span className={low ? waiting : ""}>{limitWords(limit, now)}</span>
      {/* The words above say the same, so the bar is only to look at. */}
      {current && (
        <Progress
          aria-hidden
          value={Math.max(0, 100 - limit.used)}
          className={`[&_[data-slot=progress-track]]:h-3 [&_[data-slot=progress-track]]:border [&_[data-slot=progress-track]]:border-border ${low ? "[&_[data-slot=progress-indicator]]:bg-(--c-waiting)" : ""}`}
        />
      )}
      {pace && <small className="text-sm text-muted-foreground">{pace}</small>}
    </li>
  );
}

function PlanPart({ plan, now }: { plan: Plan; now: number }) {
  return (
    <section>
      <h2 className="font-semibold text-accent">{plan.name}</h2>
      {plan.limits.length ? (
        <>
          <ul>{plan.limits.map((limit) => <LimitRow key={limit.name} limit={limit} now={now} />)}</ul>
          <small className="text-sm text-muted-foreground">Read {ageWords(Math.min(...plan.limits.map(({ at }) => at)), now)}.</small>
        </>
      ) : (
        <p>Not known yet.</p>
      )}
    </section>
  );
}

/** What is left of each plan: one line naming the limit closest to running out, which opens in place. */
export function Usage() {
  const { data, error } = useUsage();
  const now = useMinute();
  // It isn't what the page is for, so nothing is said until there is something to show.
  if (!data?.length || (error instanceof Refused && [403, 404].includes(error.status))) return null;
  const most = tightest(data, now) as { plan: Plan; limit: Limit } | null;
  return (
    <details className="group border-t border-border px-3">
      <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 py-2 [&::-webkit-details-marker]:hidden">
        <span className={`min-w-0 flex-1 ${most && most.limit.used >= near ? waiting : ""}`}>
          Usage{most && ` · ${most.plan.name} ${leftWords(most.limit)}`}
        </span>
        <ChevronDownIcon aria-hidden className="shrink-0 text-accent group-open:rotate-180" />
      </summary>
      <div className="flex flex-col gap-4 pb-4">
        {error && <p>The Mac can’t be asked just now.</p>}
        {data.map((plan) => <PlanPart key={plan.name} plan={plan} now={now} />)}
      </div>
    </details>
  );
}

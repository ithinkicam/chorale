// How much is left of each plan, under the list of agents. The Mac asks each
// program at most every five minutes, so this doesn't ask the Mac more often.
const usage = { plans: null, asked: 0, stale: false };
const usageEvery = 300000;
const usageLimit = (l) =>
  typeof l?.name === "string" && l.used >= 0 && Number.isFinite(l.used) && Number.isFinite(l.at) && [l.resetsAt, l.minutes].every((n) => n === null || Number.isFinite(n));
async function readUsage() {
  if (document.hidden || Date.now() - usage.asked < usageEvery) return false;
  usage.asked = Date.now();
  try {
    const res = await fetch("api/usage", { cache: "no-store", signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw res.status;
    const { plans } = await res.json();
    usage.plans = plans.map(({ name, limits }) => ({ name: String(name), limits: limits.filter(usageLimit) }));
    usage.stale = false;
  } catch (error) {
    if (error === 403 || error === 404) usage.plans = null;
    usage.stale = usage.plans !== null;
    // Sooner than usual, as this is often the phone waking up.
    usage.asked = Date.now() - usageEvery + 30000;
  }
  return true;
}
function usageSection() {
  const part = document.createElement("details"), summary = document.createElement("summary"), rows = document.createElement("div");
  part.className = "usage";
  part.append(summary, rows);
  let painted;
  function limitRow(limit, now) {
    const row = document.createElement("li"), pace = usageWords.paceWords(limit, now);
    row.append(text("b", limit.name), text("span", usageWords.limitWords(limit, now)));
    if (!usageWords.over(limit, now)) {
      const bar = document.createElement("i"), full = document.createElement("i");
      full.style.width = Math.max(0, 100 - limit.used) + "%";
      row.classList.toggle("near", limit.used >= usageWords.near);
      bar.setAttribute("aria-hidden", "true");
      bar.append(full);
      row.append(bar);
    }
    if (pace) row.append(text("small", pace));
    return row;
  }
  function planRows({ name, limits }, now) {
    if (!limits.length) return [text("h3", name), text("p", "Not known yet.")];
    const list = document.createElement("ul");
    list.append(...limits.map((limit) => limitRow(limit, now)));
    return [text("h3", name), list, text("small", "Read " + usageWords.ageWords(Math.min(...limits.map((l) => l.at)), now) + ".")];
  }
  function paint() {
    const now = Date.now(), next = JSON.stringify([usage.plans, usage.stale, Math.floor(now / 60000)]);
    if (next === painted) return;
    painted = next;
    part.hidden = !usage.plans?.length;
    if (part.hidden) return;
    const most = usageWords.tightest(usage.plans, now);
    summary.textContent = "Usage" + (most ? " · " + most.plan.name + " " + usageWords.leftWords(most.limit) : "");
    part.classList.toggle("near", !!most && most.limit.used >= usageWords.near);
    rows.replaceChildren(...(usage.stale ? [text("p", "The Mac can’t be asked just now.")] : []), ...usage.plans.flatMap((plan) => planRows(plan, now)));
  }
  const look = async () => {
    if (await readUsage()) paint();
  };
  paint();
  return { part, paint, look };
}

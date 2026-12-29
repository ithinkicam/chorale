import { usageFolder } from "./kept.js";
import { usageReader } from "./reader.js";
import { ageWords, limitWords, paceWords } from "./words.js";

/** `chorale usage`: how much is left of each plan, for a singer deciding where work goes. */
export async function usage(args, { env, now, out, err }) {
  if (args.length) {
    err("Usage:\n  chorale usage\n\nSays how much is left of each plan. Everyone on a plan shares it.\n");
    return 1;
  }
  // Codex's sandbox has no network, so there it gives what was last read.
  const read = usageReader({ folder: usageFolder(env), now, ...(env.CODEX_SANDBOX && { ask: {} }) });
  for (const { name, limits } of await read()) {
    if (!limits.length) out(name + ": unknown\n");
    for (const limit of limits)
      out([`${name}, ${limit.name}: ${limitWords(limit, now())}.`, paceWords(limit, now()), `Read ${ageWords(limit.at, now())}.`].filter(Boolean).join(" ") + "\n");
  }
  return 0;
}

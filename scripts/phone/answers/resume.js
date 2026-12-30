/**
 * Where a running singer is, and how their conversation could be picked up on the Mac: the session, the command and
 * the conversations before it. All of it, or a reason for none of it. `isPrivate` takes a session and its folders.
 */
export async function resumeDetails(singers, { address, app, remote, where }, isPrivate, patience = 4000) {
  // Only that Mac, or that terminal, knows.
  if (remote || app === "opencode") return { kept: "elsewhere" };
  const doubt = { kept: "unsure" };
  async function look() {
    const found = await singers.conversation(address);
    if (!found?.session) return doubt;
    const { session, command, earlier, folders } = found;
    // Without a folder, nobody can say it isn't a private one.
    if (!folders.length) return doubt;
    if (await isPrivate(session, folders)) return { kept: "private" };
    const closed = await Promise.all(earlier.map((one) => isPrivate(one, [])));
    return { where, resume: { command, session, earlier: earlier.filter((_, i) => !closed[i]) } };
  }
  let timer;
  const late = new Promise((done) => (timer = setTimeout(done, patience, doubt)));
  // Not being able to tell is never taken for an answer, and never holds up the rest of a profile.
  return Promise.race([look().catch(() => doubt), late]).finally(() => clearTimeout(timer));
}

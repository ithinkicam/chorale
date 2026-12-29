/**
 * The part of going home that the React page has: who has gone, and calling them back. It is `homecoming` with less to
 * see and one thing to do, so every check there still decides. Where they sat, their lead and anyone still here are left out.
 */
export function absent({ home, june }) {
  // No answer about June is not the same as June being away, and nor is a terminal nobody can vouch for.
  async function juneNow() {
    try {
      const { address, unsure, source } = await june();
      if (unsure && !address) return null;
      const { running, profile } = await source.read();
      if (running !== false) return { running: true };
      return { running: false, ...(profile?.command && { command: profile.command }) };
    } catch {
      return null;
    }
  }
  async function view() {
    const [{ singers }, now] = await Promise.all([home.view(), juneNow()]);
    const gone = singers.filter(({ state }) => state === "away");
    return { singers: gone.map(({ id, name, canCall, command, unsure }) => (unsure ? { id, name, canCall: false, unsure } : { id, name, canCall, ...(command && { command }) })), june: now };
  }
  return {
    acts: ["call"],
    view,
    async act(id) {
      await home.act(id, "call");
      return view();
    },
  };
}

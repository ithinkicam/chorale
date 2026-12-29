// The addresses that can send, kept apart from the read-only look's. They answer only when the Mac has sending switched on.
import { Refused } from "../live-adapter";
import { talkFrom, type Mac } from "./delivery";

const at = (path: string) => new URL("api/talk/" + path, new URL(import.meta.env.BASE_URL, location.origin));
const singer = (address: string) => at("agents/" + encodeURIComponent(address));

async function post(url: URL, body: unknown, wait: number) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Chorale": "1" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(wait),
  });
  if (!response.ok) throw new Refused(response.status);
  return response;
}

export const mac: Mac = {
  async read(address, signal) {
    const response = await fetch(singer(address), { cache: "no-store", signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]) });
    if (!response.ok) throw new Refused(response.status);
    return talkFrom(await response.json());
  },
  // Taken once the Mac says so, even if the rest of its answer is lost.
  send: async (address, message) => (await post(singer(address), message, 30000)).json().catch(() => ({})),
  edit: async (id) => (await post(at("queue"), { edit: id }, 15000)).json(),
  remove: (id) => post(at("queue"), { remove: id }, 15000),
};

export function questionFrom(result) {
  if (result?.code !== 0) return null;
  let info;
  try { info = JSON.parse(result.stdout); } catch { return null; }
  const msg = (info?.status?.msg ?? "").trim();
  return msg ? msg[0].toUpperCase() + msg.slice(1) : null;
}

export function toLookUp(agents, cache) {
  return agents.filter((a) => a.status === "blocked" && cache[a.address]?.since !== a.since).map((a) => a.address);
}

export function keepBlocked(agents, cache) {
  const blocked = new Map(agents.filter((a) => a.status === "blocked").map((a) => [a.address, a.since]));
  return Object.fromEntries(Object.entries(cache).filter(([address, entry]) => blocked.has(address) && blocked.get(address) === entry.since));
}

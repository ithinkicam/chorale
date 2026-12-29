// What this phone calls itself when it says which conversation it is showing. The
// Mac can match it to the phone's alert address. Empty while alerts are off.
let thisPhone = "";
async function phoneName({ endpoint }) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(endpoint));
  return [...new Uint8Array(hash)].map((n) => n.toString(16).padStart(2, "0")).join("");
}
function notifySetup(button, note) {
  if (
    !isSecureContext ||
    !("serviceWorker" in navigator) ||
    !("PushManager" in window) ||
    !("Notification" in window)
  )
    return;
  const [choices, needs, finishes, quiet, times, from, to, off] = ["alertChoices", "alertNeeds", "alertFinishes", "alertQuiet", "alertTimes", "alertFrom", "alertTo", "alertsOff"].map((id) => document.getElementById(id));
  const copy = "choraleAlerts";
  let subscription = null, saved = null, saving = Promise.resolve(), turn = 0, latest = null;
  const say = (text) => {
    if (note.textContent !== text) note.textContent = text;
  };
  const failed = (error) =>
    say(
      error === 404
        ? "Alerts aren't set up on the Mac yet."
        : "Couldn't turn on alerts. Try again from the Home Screen app.",
    );
  // The Mac keeps the choices. This copy is for when the phone gets a new address.
  const remembered = () => {
    try {
      return JSON.parse(localStorage.getItem(copy));
    } catch {
      return null;
    }
  };
  const remember = (value) => {
    try {
      localStorage.setItem(copy, JSON.stringify(value));
    } catch {}
  };
  const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
  async function post(body) {
    const res = await fetch("api/push", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Chorale": "1" },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw res.status;
    return res.json();
  }
  function paint() {
    button.hidden = !!subscription;
    off.hidden = !subscription;
    choices.hidden = !subscription || !saved;
    times.hidden = !quiet.checked;
  }
  function show() {
    if (saved) {
      needs.checked = saved.needs;
      finishes.checked = saved.finishes;
      quiet.checked = !!saved.quiet;
      from.value = saved.quiet?.from ?? "22:00";
      to.value = saved.quiet?.to ?? "07:00";
    }
    paint();
    say(
      !saved || saved.needs || saved.finishes
        ? "Alerts are on for this phone."
        : "No alerts will come until you choose one.",
    );
  }
  async function tell(wanted) {
    const { choices: kept = null, usual } = await post({ ...subscription.toJSON(), ...(wanted ? { choices: wanted } : {}) });
    return kept ?? usual ?? null;
  }
  async function serverKey() {
    const res = await fetch("api/push", { cache: "no-store" });
    if (!res.ok) throw res.status;
    const { publicKey } = await res.json();
    return Uint8Array.from(
      atob(publicKey.replace(/-/g, "+").replace(/_/g, "/")),
      (c) => c.charCodeAt(0),
    );
  }
  const differs = (current, key) =>
    !!current &&
    (current.byteLength !== key.length ||
      !new Uint8Array(current).every((x, i) => x === key[i]));
  async function register(key, allowNew) {
    const registration = await navigator.serviceWorker.register("sw.js");
    await navigator.serviceWorker.ready;
    let found = await registration.pushManager.getSubscription(), fresh = false;
    if (found && differs(found.options?.applicationServerKey, key)) {
      await found.unsubscribe();
      found = null;
    }
    if (!found) {
      if (!allowNew) return false;
      fresh = true;
      found = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: key,
      });
    }
    subscription = found;
    try {
      saved = await tell(fresh ? remembered() : null);
      // Quiet hours follow the phone when it travels.
      if (saved?.quiet && saved.quiet.zone !== zone()) saved = await tell({ ...saved, quiet: { ...saved.quiet, zone: zone() } });
    } catch (error) {
      subscription = null;
      throw error;
    }
    if (saved) remember(saved);
    show();
    thisPhone = await phoneName(found).catch(() => "");
    return true;
  }
  const amiss = () => quiet.checked && (!from.value || !to.value || from.value === to.value);
  const warning = "These quiet hours aren’t saved. They need two different times.";
  function choose() {
    paint();
    const bad = amiss(), last = latest ?? saved;
    if (bad) {
      say(warning);
      if (needs.checked === last.needs && finishes.checked === last.finishes) return;
    }
    const wanted = {
      needs: needs.checked,
      finishes: finishes.checked,
      quiet: bad ? last.quiet : quiet.checked ? { from: from.value, to: to.value, zone: zone() } : null,
    };
    const mine = ++turn;
    latest = wanted;
    // One at a time, so the last choice is the one the Mac keeps.
    saving = saving.then(async () => {
      if (mine !== turn || !subscription) return;
      try {
        saved = await tell(wanted);
        remember(saved);
        if (mine !== turn) return;
        latest = null;
        if (!amiss()) show();
      } catch {
        if (mine !== turn) return;
        latest = null;
        if (amiss()) {
          needs.checked = saved.needs;
          finishes.checked = saved.finishes;
          return say("Couldn’t save your last change. " + warning);
        }
        show();
        say("Couldn’t save that. Your alerts are as they were.");
      }
    });
  }
  for (const input of [needs, finishes, quiet, from, to]) input.onchange = choose;
  off.onclick = async () => {
    off.disabled = true;
    turn++;
    latest = null;
    await saving;
    try {
      const { endpoint } = subscription;
      // The phone goes first. Without its address, nothing the Mac sends arrives.
      if (!(await subscription.unsubscribe())) throw Error("Still subscribed");
      subscription = saved = null;
      thisPhone = "";
      await post({ endpoint, off: true }).catch(() => {});
      paint();
      button.focus();
      say("Alerts are off for this phone.");
    } catch {
      say("Couldn’t turn alerts off. Try again.");
    } finally {
      off.disabled = false;
    }
  };
  paint();
  if (Notification.permission === "granted")
    serverKey()
      .then((key) => register(key, false))
      .then((ok) => ok || say("Alerts are off for this phone."))
      .catch(failed);
  button.onclick = async () => {
    button.disabled = true;
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted")
        return say(
          "Alerts are off. Allow them in iPhone Settings under Notifications, then try again.",
        );
      await register(await serverKey(), true);
      needs.focus();
    } catch (error) {
      failed(error);
    } finally {
      button.disabled = false;
    }
  };
}

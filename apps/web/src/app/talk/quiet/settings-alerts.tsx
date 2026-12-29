// Wires AlertQuietControls into React Settings using the existing guarded `api/push` route
// and the phone page's `choraleAlerts` preference key. Never registers a new service worker
// under the React route's strict `default-src 'none'` CSP.
import { useEffect, useRef, useState } from "react";
import { asBefore, ENABLE_ERROR, ENABLE_NOT_READY, PERMISSION_DENIED, validChoices } from "./model.js";
import { AlertQuietControls } from "./quiet-controls";
import { createPushApiClient, keyMatches, readStoredAlerts, writeStoredAlerts } from "./transport.js";
import type { AlertChoices, QuietTransport } from "./types";

const PHONE_SCOPE = "/chorale/";
const ACCESS_DENIED = "This device isn’t allowed to manage alerts.";
const REGISTER_ON_PHONE = "Turn on alerts on the phone page first.";

const statusOf = (error: unknown) =>
  typeof error === "number" ? error : ((error as { status?: number } | null)?.status ?? 0);

function safeStorage(): Storage | undefined {
  try {
    return localStorage;
  } catch {
    return undefined;
  }
}

function supported(): boolean {
  return (
    typeof isSecureContext === "boolean" &&
    isSecureContext &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

type View =
  | { kind: "hidden" }
  | { kind: "note"; text: string; alert?: boolean }
  | { kind: "ready"; enabled: boolean; choices: AlertChoices; transport: QuietTransport };

export type AlertSettingsProps = {
  /** Base URL for the React route (defaults to `import.meta.env.BASE_URL`). */
  baseUrl?: string;
  /** Called if the server answers 403 so the host can react to revoked access. */
  onDenied?: () => void;
};

export function AlertSettings({ baseUrl = import.meta.env.BASE_URL, onDenied }: AlertSettingsProps) {
  const [view, setView] = useState<View>({ kind: "hidden" });
  const deniedRef = useRef(onDenied);
  deniedRef.current = onDenied;

  useEffect(() => {
    if (!supported()) return;
    const storage = safeStorage();
    const api = createPushApiClient(baseUrl);
    const controller = new AbortController();
    let cancelled = false;
    let subscription: PushSubscription | null = null;

    const fail = (error: unknown) => {
      const status = statusOf(error);
      if (status === 403) {
        subscription = null;
        if (!cancelled) setView({ kind: "note", text: ACCESS_DENIED, alert: true });
        deniedRef.current?.();
        return;
      }
      if (cancelled) return;
      if (status === 404) {
        setView({ kind: "note", text: ENABLE_NOT_READY });
        return;
      }
      setView({ kind: "note", text: ENABLE_ERROR });
    };

    const sync = async (sub: PushSubscription, wanted: AlertChoices | null): Promise<AlertChoices> => {
      const payload = { ...sub.toJSON(), ...(wanted ? { choices: wanted } : {}) };
      const { choices = null, usual = asBefore } = await api.post(payload);
      const confirmed = (validChoices(choices) ?? validChoices(usual) ?? asBefore) as AlertChoices;
      writeStoredAlerts(storage, confirmed);
      return confirmed;
    };

    const makeTransport = (registration: ServiceWorkerRegistration, key: Uint8Array<ArrayBuffer>): QuietTransport => ({
      async save(choices) {
        if (!subscription) throw makeError403();
        try {
          return await sync(subscription, choices);
        } catch (error) {
          if (statusOf(error) === 403) fail(error);
          throw error;
        }
      },
      async enable() {
        const permission = await Notification.requestPermission();
        if (permission !== "granted") {
          throw Object.assign(new Error(PERMISSION_DENIED), { userMessage: PERMISSION_DENIED });
        }
        const sub = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: key,
        });
        subscription = sub;
        try {
          return await sync(sub, readStoredAlerts(storage));
        } catch (error) {
          subscription = null;
          if (statusOf(error) === 403) fail(error);
          throw error;
        }
      },
      async turnOff() {
        if (!subscription) return;
        const { endpoint } = subscription;
        if (!(await subscription.unsubscribe())) throw new Error("Still subscribed");
        subscription = null;
        await api.post({ endpoint, off: true }).catch((error) => {
          if (statusOf(error) === 403) fail(error);
        });
      },
    });

    const makeError403 = () => Object.assign(new Error("Refused"), { status: 403 });

    const boot = async () => {
      if (Notification.permission === "denied") {
        setView({ kind: "note", text: PERMISSION_DENIED });
        return;
      }
      const registration = await navigator.serviceWorker.getRegistration(PHONE_SCOPE);
      if (cancelled) return;
      if (!registration) {
        setView({ kind: "note", text: REGISTER_ON_PHONE });
        return;
      }
      const key = await api.getKey(controller.signal);
      if (cancelled) return;
      const transport = makeTransport(registration, key);
      if (Notification.permission !== "granted") {
        setView({ kind: "ready", enabled: false, choices: readStoredAlerts(storage) ?? asBefore, transport });
        return;
      }
      let existing = await registration.pushManager.getSubscription();
      if (cancelled) return;
      if (existing && !keyMatches(existing.options?.applicationServerKey ?? null, key)) {
        await existing.unsubscribe();
        existing = null;
      }
      if (!existing) {
        setView({ kind: "ready", enabled: false, choices: readStoredAlerts(storage) ?? asBefore, transport });
        return;
      }
      subscription = existing;
      const confirmed = await sync(existing, null);
      if (cancelled) return;
      setView({ kind: "ready", enabled: true, choices: confirmed, transport });
    };

    void boot().catch(fail);

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [baseUrl]);

  if (view.kind === "hidden") return null;
  if (view.kind === "note") {
    return (
      <p role={view.alert ? "alert" : "status"} className="chorale-quiet-status">
        {view.text}
      </p>
    );
  }
  return (
    <AlertQuietControls
      initialChoices={view.choices}
      enabled={view.enabled}
      transport={view.transport}
    />
  );
}

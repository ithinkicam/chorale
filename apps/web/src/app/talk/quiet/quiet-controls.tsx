// Standalone conversation alert quieting controls matching mobile/attention/notify.js semantics.
// Transport is injected via props so this component touches no push APIs, storage, or server routes.
import { cn } from "cn";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  ALERTS_OFF,
  asBefore,
  buildNextChoices,
  createQuietSaver,
  DEFAULT_QUIET_FROM,
  DEFAULT_QUIET_TO,
  ENABLE_ERROR,
  ENABLE_NOT_READY,
  localTimeZone,
  QUIET_HINT,
  QUIET_WARNING,
  quietHoursInvalid,
  SAVE_ERROR,
  SAVE_ERROR_INVALID_QUIET,
  statusForChoices,
  TURN_OFF_ERROR,
  validChoices,
} from "./model.js";
import type { AlertChoices, AlertQuietControlsProps } from "./types";
import "./quiet.css";

function normalize(choices: AlertChoices | null): AlertChoices {
  return (validChoices(choices) as AlertChoices | null) ?? asBefore;
}

export function AlertQuietControls({
  initialChoices,
  enabled: initialEnabled = true,
  transport,
  timeZone,
  disabled = false,
  onSaved,
  onEnabledChange,
  className,
  id,
}: AlertQuietControlsProps) {
  const baseId = useId();
  const headingId = `${baseId}-heading`;
  const fromId = `${baseId}-from`;
  const toId = `${baseId}-to`;
  const zone = timeZone || localTimeZone();

  const [enabled, setEnabled] = useState(initialEnabled);
  const [saved, setSaved] = useState<AlertChoices>(() => normalize(initialChoices));
  const [needs, setNeeds] = useState(saved.needs);
  const [finishes, setFinishes] = useState(saved.finishes);
  const [quietEnabled, setQuietEnabled] = useState(Boolean(saved.quiet));
  const [from, setFrom] = useState(saved.quiet?.from ?? DEFAULT_QUIET_FROM);
  const [to, setTo] = useState(saved.quiet?.to ?? DEFAULT_QUIET_TO);
  const [status, setStatus] = useState(() => (initialEnabled ? statusForChoices(saved) : ALERTS_OFF));
  const [busy, setBusy] = useState(false);

  const enableButtonRef = useRef<HTMLButtonElement>(null);
  const needsCheckboxRef = useRef<HTMLButtonElement>(null);
  const pendingFocusRef = useRef<"enable" | "needs" | null>(null);

  const savedRef = useRef(saved);
  savedRef.current = saved;
  const draftRef = useRef({ needs, finishes, quietEnabled, from, to });
  draftRef.current = { needs, finishes, quietEnabled, from, to };
  const transportRef = useRef(transport);
  transportRef.current = transport;
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;
  const onEnabledChangeRef = useRef(onEnabledChange);
  onEnabledChangeRef.current = onEnabledChange;

  const saverRef = useRef<ReturnType<typeof createQuietSaver> | null>(null);
  if (!saverRef.current) {
    saverRef.current = createQuietSaver(
      (choices: AlertChoices) => transportRef.current.save(choices),
      (event: { type: "saved" | "error"; choices?: AlertChoices; stale?: boolean; invalidNow: boolean }) => {
        if (event.type === "saved" && event.choices) {
          const confirmed = event.choices;
          // Always record what the Mac confirmed so a later failure rolls back accurately.
          setSaved(confirmed);
          savedRef.current = confirmed;
          if (event.stale) return;
          onSavedRef.current?.(confirmed);
          if (!event.invalidNow) {
            setNeeds(confirmed.needs);
            setFinishes(confirmed.finishes);
            setQuietEnabled(Boolean(confirmed.quiet));
            setFrom(confirmed.quiet?.from ?? DEFAULT_QUIET_FROM);
            setTo(confirmed.quiet?.to ?? DEFAULT_QUIET_TO);
            setStatus(statusForChoices(confirmed));
          }
          return;
        }
        const current = savedRef.current;
        setNeeds(current.needs);
        setFinishes(current.finishes);
        if (event.invalidNow) {
          setStatus(SAVE_ERROR_INVALID_QUIET);
          return;
        }
        setQuietEnabled(Boolean(current.quiet));
        setFrom(current.quiet?.from ?? DEFAULT_QUIET_FROM);
        setTo(current.quiet?.to ?? DEFAULT_QUIET_TO);
        setStatus(SAVE_ERROR);
      },
    );
  }

  useEffect(() => {
    saverRef.current?.revive();
    return () => saverRef.current?.dispose();
  }, []);

  // Move focus after the target control is mounted and enabled again.
  useEffect(() => {
    if (busy || !pendingFocusRef.current) return;
    if (pendingFocusRef.current === "needs" && enabled) {
      needsCheckboxRef.current?.focus();
      pendingFocusRef.current = null;
    } else if (pendingFocusRef.current === "enable" && !enabled) {
      enableButtonRef.current?.focus();
      pendingFocusRef.current = null;
    }
  }, [busy, enabled]);

  // Follow the phone's time zone when it travels while alerts are active.
  useEffect(() => {
    if (!enabled || !saved.quiet || saved.quiet.zone === zone) return;
    const wanted: AlertChoices = { ...saved, quiet: { ...saved.quiet, zone } };
    void saverRef.current?.enqueue(
      wanted,
      () => quietHoursInvalid(draftRef.current.quietEnabled, draftRef.current.from, draftRef.current.to),
    );
  }, [enabled, saved, zone]);

  const applyDraft = (next: { needs: boolean; finishes: boolean; quietEnabled: boolean; from: string; to: string }) => {
    setNeeds(next.needs);
    setFinishes(next.finishes);
    setQuietEnabled(next.quietEnabled);
    setFrom(next.from);
    setTo(next.to);
    draftRef.current = next;

    const last = (saverRef.current?.getLatest() as AlertChoices | null) ?? savedRef.current;
    const { invalid, choices } = buildNextChoices({ ...next, zone }, last.quiet);
    if (invalid) {
      setStatus(QUIET_WARNING);
      if (next.needs === last.needs && next.finishes === last.finishes) return;
    }
    if (!choices) return;
    void saverRef.current?.enqueue(
      choices,
      () => quietHoursInvalid(draftRef.current.quietEnabled, draftRef.current.from, draftRef.current.to),
    );
  };

  const handleEnable = async () => {
    if (!transportRef.current.enable || busy || disabled) return;
    setBusy(true);
    try {
      const result = await transportRef.current.enable();
      const confirmed = normalize(result);
      setEnabled(true);
      setSaved(confirmed);
      savedRef.current = confirmed;
      setNeeds(confirmed.needs);
      setFinishes(confirmed.finishes);
      setQuietEnabled(Boolean(confirmed.quiet));
      setFrom(confirmed.quiet?.from ?? DEFAULT_QUIET_FROM);
      setTo(confirmed.quiet?.to ?? DEFAULT_QUIET_TO);
      setStatus(statusForChoices(confirmed));
      pendingFocusRef.current = "needs";
      onEnabledChangeRef.current?.(true);
      onSavedRef.current?.(confirmed);
    } catch (error) {
      const detail = error as { status?: number; userMessage?: string } | null;
      setStatus(
        typeof detail?.userMessage === "string"
          ? detail.userMessage
          : error === 404 || detail?.status === 404
            ? ENABLE_NOT_READY
            : ENABLE_ERROR,
      );
      pendingFocusRef.current = "enable";
    } finally {
      setBusy(false);
    }
  };

  const handleTurnOff = async () => {
    if (!transportRef.current.turnOff || busy || disabled) return;
    setBusy(true);
    await saverRef.current?.cancel();
    try {
      await transportRef.current.turnOff();
      setEnabled(false);
      setStatus(ALERTS_OFF);
      pendingFocusRef.current = "enable";
      onEnabledChangeRef.current?.(false);
    } catch {
      setStatus(TURN_OFF_ERROR);
    } finally {
      setBusy(false);
    }
  };

  const controlsDisabled = disabled || busy;

  return (
    <section
      id={id}
      aria-label="Alerts"
      className={cn("chorale-quiet", className)}
      data-slot="alert-quiet-controls"
      data-enabled={enabled ? "true" : "false"}
    >
      {!enabled && transport.enable && (
        <Button
          ref={enableButtonRef}
          type="button"
          className="chorale-quiet-action"
          disabled={controlsDisabled}
          onClick={() => void handleEnable()}
        >
          Turn on alerts for this phone
        </Button>
      )}
      {enabled && (
        <div role="group" aria-labelledby={headingId} className="chorale-quiet-group">
          <p id={headingId} className="chorale-quiet-heading">Alert me</p>
          <label className="chorale-quiet-option" data-disabled={controlsDisabled ? "true" : undefined}>
            <Checkbox
              ref={needsCheckboxRef}
              checked={needs}
              disabled={controlsDisabled}
              onCheckedChange={(checked) => applyDraft({ ...draftRef.current, needs: Boolean(checked) })}
            />
            <span>When a singer needs me</span>
          </label>
          <label className="chorale-quiet-option" data-disabled={controlsDisabled ? "true" : undefined}>
            <Checkbox
              checked={finishes}
              disabled={controlsDisabled}
              onCheckedChange={(checked) => applyDraft({ ...draftRef.current, finishes: Boolean(checked) })}
            />
            <span>When a singer finishes something I asked for</span>
          </label>
          <label className="chorale-quiet-option" data-disabled={controlsDisabled ? "true" : undefined}>
            <Checkbox
              checked={quietEnabled}
              disabled={controlsDisabled}
              onCheckedChange={(checked) => applyDraft({ ...draftRef.current, quietEnabled: Boolean(checked) })}
            />
            <span>Quiet hours</span>
          </label>
          {quietEnabled && (
            <div className="chorale-quiet-times" data-slot="quiet-times">
              <div className="chorale-quiet-time-row">
                <label htmlFor={fromId} className="chorale-quiet-time-field">
                  <span>From</span>
                  <input
                    id={fromId}
                    type="time"
                    className="chorale-quiet-time-input"
                    value={from}
                    disabled={controlsDisabled}
                    onChange={(event) => applyDraft({ ...draftRef.current, from: event.target.value })}
                  />
                </label>
                <label htmlFor={toId} className="chorale-quiet-time-field">
                  <span>Until</span>
                  <input
                    id={toId}
                    type="time"
                    className="chorale-quiet-time-input"
                    value={to}
                    disabled={controlsDisabled}
                    onChange={(event) => applyDraft({ ...draftRef.current, to: event.target.value })}
                  />
                </label>
              </div>
              <p className="chorale-quiet-hint">{QUIET_HINT}</p>
            </div>
          )}
        </div>
      )}
      <p role="status" className="chorale-quiet-status">{status}</p>
      {enabled && transport.turnOff && (
        <Button
          type="button"
          variant="outline"
          className="chorale-quiet-action"
          disabled={controlsDisabled}
          onClick={() => void handleTurnOff()}
        >
          Turn alerts off on this phone
        </Button>
      )}
    </section>
  );
}

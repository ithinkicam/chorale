import { cn } from "cn";
import { useEffect, useId } from "react";
import { Button } from "@/components/ui/button";
import { ALOUD_RATES } from "./preferences";
import { ALOUD_SAMPLE_ID, type ReadAloudState } from "./use-read-aloud";
import "./aloud.css";

export interface AloudSettingsProps {
  aloud: ReadAloudState;
  /** Whether the settings dialog/panel is open; keeps status text scoped like mobile/aloud.js. */
  open?: boolean;
  /** Words-only mode renders strictly plain labels with no decorative styling. */
  wordsOnly?: boolean;
  className?: string;
}

/**
 * Reusable local-only read-aloud settings section matching mobile/page.html.
 * Voices are strictly on-device (`localService === true`); no remote TTS exists here.
 */
export function AloudSettings({
  aloud,
  open = true,
  wordsOnly = false,
  className,
}: AloudSettingsProps) {
  const id = useId();
  const checkboxId = `${id}-on`;
  const voiceId = `${id}-voice`;
  const rateId = `${id}-rate`;
  const noteId = `${id}-note`;

  useEffect(() => {
    if (!open) aloud.stopSample();
  }, [open, aloud.stopSample]);

  useEffect(() => () => aloud.stopSample(), [aloud.stopSample]);

  if (!aloud.supported) return null;

  const selectedVoice = aloud.voices.some((v) => v.voiceURI === aloud.preferences.voice)
    ? aloud.preferences.voice
    : "";
  const tryingSample = aloud.readingId === ALOUD_SAMPLE_ID;

  return (
    <section
      aria-label="Reading aloud"
      className={cn("chorale-aloud", wordsOnly && "chorale-aloud--words-only", className)}
      data-slot="aloud-settings"
    >
      <label htmlFor={checkboxId} className="chorale-aloud__toggle">
        <input
          id={checkboxId}
          type="checkbox"
          checked={aloud.preferences.on}
          onChange={(event) => aloud.updatePreferences({ on: event.target.checked })}
        />
        <span>Offer to read replies aloud</span>
      </label>

      {aloud.preferences.on && (
        <div className="chorale-aloud__choices">
          <label htmlFor={voiceId} className="chorale-aloud__field">
            <span>Voice</span>
            <select
              id={voiceId}
              className="chorale-aloud__select"
              value={selectedVoice}
              onChange={(event) => aloud.updatePreferences({ voice: event.target.value })}
            >
              <option value="">
                {aloud.voices.length ? "Automatic" : "No voices found yet"}
              </option>
              {aloud.voices.map((voice) => (
                <option key={voice.voiceURI} value={voice.voiceURI}>
                  {voice.name} · {voice.lang}
                </option>
              ))}
            </select>
          </label>

          <label htmlFor={rateId} className="chorale-aloud__field">
            <span>Speed</span>
            <select
              id={rateId}
              className="chorale-aloud__select"
              value={String(aloud.preferences.rate)}
              onChange={(event) => aloud.updatePreferences({ rate: Number(event.target.value) })}
            >
              {ALOUD_RATES.map((option) => (
                <option key={option.value} value={String(option.value)}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>

          <Button
            type="button"
            variant="secondary"
            className="chorale-aloud__button h-auto py-2"
            onClick={aloud.startSample}
          >
            {tryingSample ? "Stop" : "Try this voice"}
          </Button>

          <p id={noteId} role="status" className="chorale-aloud__note">
            {open ? aloud.trouble : ""}
          </p>
        </div>
      )}
    </section>
  );
}

export interface ReadAloudButtonProps {
  aloud: ReadAloudState;
  /** Stable identifier for the message being read (for example turn id). */
  messageId: string;
  /** Message text (Markdown is converted to plain sentences locally). */
  text: string;
  /** Optional prefix announced before the message (e.g. when a singer is waiting). */
  waitingPrefix?: string;
  /** True for the bar-level "Read latest reply" / "Stop reading" control. */
  latest?: boolean;
  /** True when the keyboard or another drawer crowds the bar; Stop always stays visible. */
  crowded?: boolean;
  /** Words-only mode keeps strictly plain text labels. */
  wordsOnly?: boolean;
  /** Runs immediately before starting speech (e.g. blur composer textarea so dictation mic misses playback). */
  onBeforeSpeak?: () => void;
  className?: string;
}

/**
 * Per-message or latest-reply read-aloud toggle.
 * Stop always stays available while this control's message is being read.
 */
export function ReadAloudButton({
  aloud,
  messageId,
  text,
  waitingPrefix,
  latest = false,
  crowded = false,
  wordsOnly = false,
  onBeforeSpeak,
  className,
}: ReadAloudButtonProps) {
  const isReading = aloud.readingId === messageId;
  const hasWords = text.trim().length > 0;
  if (!isReading && (!aloud.enabled || !hasWords || (latest && crowded))) return null;

  const label = latest
    ? isReading
      ? "Stop reading"
      : "Read latest reply"
    : isReading
      ? "Stop"
      : "Read";

  return (
    <Button
      type="button"
      variant={isReading ? "default" : "outline"}
      className={cn(
        "chorale-aloud__button h-auto py-2",
        wordsOnly && "chorale-aloud__button--plain",
        className,
      )}
      data-slot="read-aloud-button"
      aria-pressed={isReading}
      onClick={() => {
        if (!isReading) onBeforeSpeak?.();
        aloud.toggle(messageId, text, waitingPrefix ? { waitingPrefix } : undefined);
      }}
    >
      {label}
    </Button>
  );
}

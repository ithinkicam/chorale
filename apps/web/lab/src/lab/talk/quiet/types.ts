/** Quiet hours window in 24-hour HH:MM local time for an IANA time zone. */
export type QuietHours = {
  from: string;
  to: string;
  zone: string;
};

/** Phone alert choices matching `scripts/phone/alerts/choices.js`. */
export type AlertChoices = {
  needs: boolean;
  finishes: boolean;
  quiet: QuietHours | null;
};

/** Injected transport for alert quieting. Keeps the component free of push APIs and fetch calls. */
export type QuietTransport = {
  save: (choices: AlertChoices) => Promise<AlertChoices>;
  enable?: () => Promise<AlertChoices | null>;
  turnOff?: () => Promise<void>;
};

export type AlertQuietControlsProps = {
  /** Initial server-confirmed choices, or null when alerts are not yet configured. */
  initialChoices: AlertChoices | null;
  /** Whether this device currently has alerts enabled. */
  enabled?: boolean;
  /** Injected persistence/subscription transport. */
  transport: QuietTransport;
  /** Optional IANA time zone override (defaults to the browser's resolved time zone). */
  timeZone?: string;
  /** Disables all controls when true. */
  disabled?: boolean;
  /** Called whenever server-confirmed choices change. */
  onSaved?: (choices: AlertChoices) => void;
  /** Called whenever enabled state changes via enable/turnOff actions. */
  onEnabledChange?: (enabled: boolean) => void;
  className?: string;
  id?: string;
};

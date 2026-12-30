import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { useMutation } from "@tanstack/react-query";
import { ChevronLeftIcon, SettingsIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useVisibleHeight, wear } from "../frame";
import { Reload, useUpdate } from "./update";
import { Refused } from "../live-adapter";
import { YourProfile } from "./me/entry";
import { Places, type PlaceId } from "./places";
import { TextSizeControls, useTextSizePreference } from "../preferences";
import { AlertSettings } from "../talk/quiet";

export const iconButton = "h-auto min-h-[44px] min-w-[44px] px-[10px]";

/** A page's size, colors and settings. `keyboard` is true while something like a keyboard takes room. */
export function usePage() {
  const [settings, setSettings] = useState(false);
  // Followed while the settings are closed too, and shared with the phone page.
  const text = useTextSizePreference();
  const [device, setDevice] = useState<boolean | null>(null);
  useLayoutEffect(() => {
    if (!CSS.supports("font", "-apple-system-body")) return;
    try {
      const mode = localStorage.getItem("choraleTypeMode");
      setDevice(mode === "device");
    } catch { setDevice(false); }
  }, []);
  useLayoutEffect(() => {
    document.documentElement.toggleAttribute("data-device-type", device === true);
  }, [device]);
  function followDevice(enabled: boolean) {
    setDevice(enabled);
    try { localStorage.setItem("choraleTypeMode", enabled ? "device" : "custom"); } catch {}
  }
  const update = useUpdate(settings);
  const root = useRef<HTMLDivElement>(null);
  const keyboard = useVisibleHeight(root);
  // Opened from a link, nothing has colored the page yet. A theme chosen in the preview stays.
  useLayoutEffect(() => {
    if (!document.documentElement.style.getPropertyValue("--c-background")) wear("Midnight");
  }, []);
  const className = `[container-type:size] fixed inset-x-0 top-0 mx-auto flex h-dvh max-w-3xl flex-col overflow-y-auto pt-[env(safe-area-inset-top)] ${keyboard ? "" : "pb-[env(safe-area-inset-bottom)]"}`;
  return { settings, setSettings, update, text, device, followDevice, keyboard, frame: { ref: root, className } };
}
export type PageState = ReturnType<typeof usePage>;

export const SettingsButton = ({ page: { settings, setSettings, update }, quiet }: { page: PageState; quiet?: boolean }) => (
  <Button variant={quiet ? "ghost" : "outline"} className={iconButton} aria-description={update ? "New version available" : undefined} aria-expanded={settings} aria-controls="live-settings" onClick={() => setSettings(!settings)}>
    {update && <span aria-hidden="true" className="text-accent">↑</span>}<SettingsIcon className={quiet ? "size-[22px]" : ""} /><span className="sr-only">Settings</span>
  </Button>
);

export const Settings = ({ page: { text, update, device, followDevice }, children }: { page: PageState; children?: ReactNode }) => (
  <section id="live-settings" aria-label="Settings" className="flex max-h-[50cqh] shrink-0 flex-col gap-2 overflow-y-auto border-b border-border p-3 *:shrink-0">
    {update && <Reload />}
    {device !== null && <label className="flex min-h-[44px] items-center gap-2">
      <input type="checkbox" className="size-[22px]" checked={device} onChange={event => followDevice(event.target.checked)} />
      Follow device text size
    </label>}
    {!device && <TextSizeControls value={text.size} onChange={text.setSize} />}
    {children}
  </section>
);

/** One switch in the settings. */
export const Switch = ({ checked, disabled, onChange, children }: { checked: boolean; disabled?: boolean; onChange: (checked: boolean) => void; children: ReactNode }) => (
  <label className="flex min-h-[44px] shrink-0 items-center gap-3">
    <input type="checkbox" className="size-6 shrink-0 accent-(--c-action)" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
    <span className="min-w-0">{children}</span>
  </label>
);

type Props = {
  page: PageState;
  /** Leave it out where the contents have a heading of their own. */
  title?: string;
  /** Takes focus when this page opens from another one here. Leave it out where the contents take focus themselves. */
  heading?: RefObject<HTMLHeadingElement | null>;
  back?: { name: string; go: () => void };
  /** Buttons for the header, before Settings. */
  tools?: ReactNode;
  /** This page's own switches, after the size of the words. */
  settings?: ReactNode;
  /** While its writing box is in use. With the keyboard up, the words and the box then get all the room. */
  writing?: boolean;
  /** Which door of the bottom bar this is. Without it there is no bar. */
  at?: PlaceId;
  children: ReactNode;
};

declare module "@tanstack/react-router" {
  interface HistoryState {
    /** What led here, as the way back names it. Without it, nothing in the app did. */
    from?: string;
  }
}

// Opened by its address, a page leaves focus where the browser put it.
let opened = false;

/** The header, settings and bottom bar around any page that can answer. */
export function Page({ page, title, heading, back, tools, settings, writing, at, children }: Props) {
  const small = page.keyboard && !!writing;
  const own = useRef(heading);
  // Routes an api/push 403 through the client's shared MutationCache refusal rule without a module cycle.
  const reportDenied = useMutation({
    networkMode: "always",
    mutationFn: async () => {
      throw new Refused(403);
    },
  });
  useEffect(() => {
    // What was pressed went with the last page, so the keyboard starts from the top of this one.
    if (opened && (!document.activeElement || document.activeElement === document.body)) own.current?.current?.focus({ preventScroll: true });
    opened = true;
  }, []);
  return (
    <div {...page.frame}>
      <header className={`${small ? "hidden" : "flex"} shrink-0 items-center gap-[8px] border-b border-border px-[8px] py-[4px]`}>
        {back && <Button variant="ghost" className={iconButton} onClick={back.go}><ChevronLeftIcon className="size-[22px]" /><span className="sr-only">{back.name}</span></Button>}
        {/* The title gives way first where there's no room. */}
        {title === undefined ? <span className="flex-1" /> : (
          <h1 ref={heading} tabIndex={-1} className={`min-w-0 flex-1 truncate text-base font-semibold text-accent ${back ? "@max-[280px]:sr-only" : "pl-[4px]"}`}>{title}</h1>
        )}
        {tools}
        <SettingsButton quiet page={page} />
      </header>
      {page.settings && !small && <Settings page={page}><YourProfile />{settings}<AlertSettings onDenied={() => reportDenied.mutate()} /></Settings>}
      <main className="flex min-h-0 flex-1 flex-col">{children}</main>
      {at && !small && <Places at={at} />}
    </div>
  );
}

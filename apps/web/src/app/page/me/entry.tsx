import { Link, useLocation } from "@tanstack/react-router";
import { useEdits } from "./edits";
import { pictureUrl } from "./profile";

/** The way to her own page, from the settings of every page that can answer. */
export function YourProfile() {
  const { picture } = useEdits();
  if (useLocation({ select: ({ pathname }) => pathname }).endsWith("/me")) return null;
  return (
    <Link to="/me" state={{ from: "Back" }} className="flex min-h-[48px] items-center gap-3 rounded-lg hover:bg-card">
      <img alt="" className="pixel shrink-0" src={pictureUrl(picture)} width={48} height={48} />
      <span className="min-w-0 text-accent">Your profile</span>
    </Link>
  );
}

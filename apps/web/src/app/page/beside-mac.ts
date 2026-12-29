import { redirect } from "@tanstack/react-router";
import { liveAvailable } from "../live-adapter";

/** For a route's `beforeLoad`. Without a Mac beside it, as while developing, there is only the preview. */
export function besideMac() {
  if (!liveAvailable) throw redirect({ to: "/preview", replace: true });
}

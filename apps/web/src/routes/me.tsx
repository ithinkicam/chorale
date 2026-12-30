import { createFileRoute } from "@tanstack/react-router";
import { Mine } from "../app/page/mine";
import { besideMac } from "../app/page/beside-mac";

export const Route = createFileRoute("/me")({
  beforeLoad: besideMac,
  head: () => ({ meta: [{ title: "Your profile · Chorale" }] }),
  component: Mine,
});

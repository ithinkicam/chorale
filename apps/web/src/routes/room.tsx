import { createFileRoute } from "@tanstack/react-router";
import { besideMac } from "../app/page/beside-mac";
import { Room } from "../app/room/room";

export const Route = createFileRoute("/room")({
  beforeLoad: besideMac,
  head: () => ({ meta: [{ title: "Green Room · Chorale" }] }),
  component: Room,
});

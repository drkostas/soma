"use client";

import { useVisitorZone } from "@/lib/use-visitor-zone";

const WRITE = { both: "toLocaleString", date: "toLocaleDateString", time: "toLocaleTimeString" } as const;

/** A moment, written in the zone of the person who looks at it (see `useVisitorZone`). */
export function LocalTime({ at, show = "both" }: { at: string | Date; show?: keyof typeof WRITE }) {
  const timeZone = useVisitorZone();
  const moment = new Date(at);
  if (Number.isNaN(moment.getTime())) return "—";
  return <time dateTime={moment.toISOString()}>{moment[WRITE[show]]("en-US", { timeZone })}</time>;
}

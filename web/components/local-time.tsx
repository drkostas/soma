"use client";

import { useSyncExternalStore } from "react";

const never = () => () => {};
const WRITE = { both: "toLocaleString", date: "toLocaleDateString", time: "toLocaleTimeString" } as const;

/**
 * A moment, written in the zone of the person who looks at it.
 *
 * The server does not know that zone. So the page arrives with the time in UTC, the browser draws the same
 * words first, and directly after that it writes its own time. Without that first step the words of the
 * server and of the browser differ, and React throws that part of the page away (error 418).
 */
export function LocalTime({ at, show = "both" }: { at: string | Date; show?: keyof typeof WRITE }) {
  const here = useSyncExternalStore(never, () => true, () => false);
  const moment = new Date(at);
  if (Number.isNaN(moment.getTime())) return "—";
  return <time dateTime={moment.toISOString()}>{moment[WRITE[show]]("en-US", here ? {} : { timeZone: "UTC" })}</time>;
}

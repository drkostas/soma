"use client";

import { useSyncExternalStore } from "react";

const never = () => () => {};

/**
 * The zone to write a moment in. "UTC" on the server and in the first drawing of the browser, and after
 * that `undefined`, which is the visitor's own zone.
 *
 * The server does not know the zone of the visitor. If the browser used it at once, its words would differ
 * from the ones the server sent, and React would throw that part of the page away (error 418).
 */
export const useVisitorZone = (): "UTC" | undefined =>
  useSyncExternalStore(never, () => undefined, () => "UTC" as const);

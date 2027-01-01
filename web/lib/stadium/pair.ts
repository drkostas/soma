/** The two colour pairs of the music pages. The choice stays in this browser, like the other settings of these pages. */
import { useSyncExternalStore } from "react";

export type Pair = "violet" | "red";
export const PAIRS: ReadonlyArray<{ id: Pair; name: string }> = [
  { id: "violet", name: "Violet and lime" },
  { id: "red", name: "Red and yellow" },
];

const KEY = "playlist_colours";
const CHANGED = "playlist-colours";

/** Anything that is not one of the pairs is the first one. */
export const asPair = (value: string | null): Pair => (value === "red" ? "red" : "violet");

export function choosePair(pair: Pair): void {
  localStorage.setItem(KEY, pair);
  window.dispatchEvent(new Event(CHANGED));
}

function subscribe(changed: () => void): () => void {
  window.addEventListener(CHANGED, changed);
  window.addEventListener("storage", changed);
  return () => {
    window.removeEventListener(CHANGED, changed);
    window.removeEventListener("storage", changed);
  };
}

export const usePair = (): Pair => useSyncExternalStore(subscribe, () => asPair(localStorage.getItem(KEY)), () => "violet");

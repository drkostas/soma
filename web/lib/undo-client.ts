/** The browser's side of taking back a food-log action (#1375). Each answers whether it worked. */
import type { LogRow } from "@/lib/log-restore";

async function send(url: string, body?: unknown): Promise<boolean> {
  const r = await fetch(url, body === undefined
    ? { method: "DELETE" }
    : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return r.ok;
}

/** Offers an Undo button for an action that has just been done. */
export type OfferUndo = (label: string, action: () => Promise<boolean>) => void;

/** Puts removed rows back, and removes the meals the action had added. */
export const restoreLog = (change: { meals?: LogRow[]; drinks?: LogRow[]; remove_meals?: number[] }) => send("/api/nutrition/restore", change);
export const removeMeal = (id: number) => send(`/api/nutrition/log-meal?id=${id}`);
export const removeDrink = (id: number) => send(`/api/nutrition/log-drink?id=${id}`);
export const setSkipped = (date: string, slot: string, skipped: boolean) => send("/api/nutrition/skip-slot", { date, slot, skipped });
export const reopenDay = (date: string) => send("/api/nutrition/reopen-day", { date });

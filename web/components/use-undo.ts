"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { dismissUndo, emptyUndo, liveUndo, msUntilNextExpiry, pruneUndo, pushUndo, takeUndo, type UndoStack } from "macro-engine-core";

/** What takes an action back. False when it could not. */
export type UndoAction = () => Promise<boolean>;

/**
 * The actions that can still be taken back (#1375). macro-engine-core's undo stack keeps, orders and
 * expires them; this hook gives it a clock and React state.
 */
export function useUndo() {
  const [stack, setStack] = useState<UndoStack<UndoAction>>(emptyUndo);
  // The same stack outside React's batching, so one entry can never be taken twice by a double click.
  const latest = useRef(stack);
  const [failed, setFailed] = useState<string | null>(null);

  const put = useCallback((next: UndoStack<UndoAction>) => {
    latest.current = next;
    setStack(next);
  }, []);

  useEffect(() => {
    const ms = msUntilNextExpiry(stack, Date.now());
    if (ms === null) return;
    const t = setTimeout(() => put(pruneUndo(latest.current, Date.now())), ms + 20);
    return () => clearTimeout(t);
  }, [stack, put]);

  const offer = useCallback((label: string, action: UndoAction) => {
    setFailed(null);
    put(pushUndo(latest.current, label, action, Date.now()));
  }, [put]);

  const undo = useCallback(async (id: number) => {
    const { stack: next, entry } = takeUndo(latest.current, Date.now(), id);
    put(next);
    if (!entry) return;
    const ok = await entry.action().catch(() => false);
    setFailed(ok ? null : `Could not take back "${entry.label}".`);
  }, [put]);

  const dismiss = useCallback((id: number) => put(dismissUndo(latest.current, id)), [put]);
  const clearFailed = useCallback(() => setFailed(null), []);

  // Every entry in the state is live: the timer above removes each one as it expires.
  return { entries: liveUndo(stack, 0), offer, undo, dismiss, failed, clearFailed };
}

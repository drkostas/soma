"use client";

import { X } from "lucide-react";
import type { useUndo } from "@/components/use-undo";

/** The actions that can be taken back, newest first, each with an Undo button for a few seconds (#1375). */
export function UndoBar({ undo }: { undo: ReturnType<typeof useUndo> }) {
  const { entries, failed } = undo;
  if (entries.length === 0 && !failed) return null;
  const row = "pointer-events-auto flex w-full max-w-sm items-center gap-3 rounded-lg border bg-card px-4 py-2.5 text-sm shadow-lg";
  return (
    <div className="pointer-events-none fixed inset-x-4 bottom-20 z-50 flex flex-col items-center gap-2" role="status" aria-live="polite" data-testid="undo-bar">
      {failed && (
        <div className={`${row} border-red-500/50`}>
          <span className="min-w-0 flex-1 text-red-500">{failed}</span>
          <button type="button" onClick={undo.clearFailed} aria-label="Dismiss" className="text-muted-foreground hover:text-foreground"><X className="h-3.5 w-3.5" /></button>
        </div>
      )}
      {entries.map((e) => (
        <div key={e.id} className={row}>
          <span className="min-w-0 flex-1 truncate">{e.label}</span>
          <button type="button" onClick={() => void undo.undo(e.id)} data-testid={`undo-${e.id}`} className="font-medium text-primary underline-offset-2 hover:underline">Undo</button>
          <button type="button" onClick={() => undo.dismiss(e.id)} aria-label={`Dismiss "${e.label}"`} className="text-muted-foreground hover:text-foreground"><X className="h-3.5 w-3.5" /></button>
        </div>
      ))}
    </div>
  );
}

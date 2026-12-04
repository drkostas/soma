"use client";

import { useCallback, useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dumbbell, ExternalLink, Loader2 } from "lucide-react";

type QueueAction = "skip" | "mark" | "requeue" | "resend" | "reconcile";

interface QueueWorkout {
  hevyId: string;
  title: string | null;
  startTime: string | null;
  workoutDate: string | null;
  state: string;
  words: string;
  activityId: string | null;
  error: string | null;
  refusals: number;
  actions: QueueAction[];
}

/** The states that need the user, or are about to happen. The rest are on Garmin already. */
const OPEN_STATES = new Set(["edited", "stuck", "retrying", "queued", "waiting", "before_start", "skipped", "marked"]);

const STATE_STYLE: Record<string, string> = {
  stuck: "border-red-500/50 text-red-400",
  edited: "border-amber-500/50 text-amber-400",
  retrying: "border-amber-500/50 text-amber-400",
  queued: "border-sky-500/50 text-sky-400",
  waiting: "border-sky-500/50 text-sky-400",
  before_start: "border-border text-muted-foreground",
  skipped: "border-border text-muted-foreground",
  marked: "border-green-600/50 text-green-500",
  on_garmin: "border-green-600/50 text-green-500",
  named: "border-green-600/50 text-green-500",
  matched: "border-green-600/50 text-green-500",
};

const ACTION_WORDS: Record<QueueAction, string> = {
  skip: "Skip",
  mark: "Already on Garmin",
  requeue: "Put back in the queue",
  resend: "Send to Garmin again",
  reconcile: "Look for it on Garmin",
};

/** A `YYYY-MM-DD` day as the list shows it, built from its parts so the server and the browser agree. */
function dayLabel(day: string | null | undefined): string {
  const m = (day ?? "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return "";
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${Number(m[3])} ${months[Number(m[2]) - 1]} ${m[1]}`;
}

/**
 * Where each Hevy workout stands on its way to Garmin (#1279), with the actions it allows: skip a
 * workout so it is never uploaded, record that it is on Garmin already, or put a skipped, marked or
 * refused workout back in the queue for the next sync.
 */
export function HevyGarminQueue() {
  const [workouts, setWorkouts] = useState<QueueWorkout[] | null>(null);
  const [startDate, setStartDate] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [marking, setMarking] = useState<string | null>(null);
  const [activityInput, setActivityInput] = useState("");
  const [confirming, setConfirming] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/connections/hevy-garmin", { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "The list did not load");
      setWorkouts(data.workouts ?? []);
      setStartDate(data.startDate ?? null);
      setFailed(null);
    } catch (e) {
      setFailed(e instanceof Error ? e.message : "The list did not load");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function act(w: QueueWorkout, action: QueueAction, activityId?: string) {
    setBusy(w.hevyId);
    setMessage(null);
    try {
      const res = await fetch(`/api/connections/hevy-garmin/${encodeURIComponent(w.hevyId)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(activityId ? { action, activity_id: activityId } : { action }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMessage(data.error ?? "Not changed");
      } else {
        setMarking(null);
        setConfirming(null);
        setActivityInput("");
        setMessage(`${w.title ?? "Workout"}: ${data.message ?? ACTION_DONE[action]}`);
        await load();
      }
    } catch {
      setMessage("Not changed, the server did not answer");
    } finally {
      setBusy(null);
    }
  }

  const open = (workouts ?? []).filter((w) => OPEN_STATES.has(w.state));
  const shown = showAll ? workouts ?? [] : open;
  const needsLook = open.filter((w) => w.state === "stuck" || w.state === "retrying").length;
  const edited = open.filter((w) => w.state === "edited").length;

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-accent">
              <Dumbbell className="h-5 w-5 text-accent-foreground" />
            </div>
            <div>
              <CardTitle className="text-[1rem]">Hevy workouts on their way to Garmin</CardTitle>
              <p className="text-xs text-muted-foreground mt-0.5">
                {startDate ? `Workouts from ${dayLabel(startDate)} on are uploaded. ` : ""}
                Skip a workout, record one that is on Garmin already, send a refused one again, or send
                one edited in Hevy into the same Garmin activity again.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {edited > 0 && (
              <Badge variant="outline" className="text-xs border-amber-500/50 text-amber-400">
                {edited} edited in Hevy
              </Badge>
            )}
            {needsLook > 0 && (
              <Badge variant="outline" className="text-xs border-red-500/50 text-red-400">
                {needsLook} refused by Garmin
              </Badge>
            )}
            <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setShowAll((v) => !v)}>
              {showAll ? "Only the open ones" : "Show the last 30 days"}
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent>
        {failed ? (
          <p className="text-sm text-red-400">{failed}</p>
        ) : workouts === null ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading
          </p>
        ) : shown.length === 0 ? (
          <p className="text-sm text-muted-foreground py-2">
            Nothing is waiting. Every Hevy workout from the last 30 days is on Garmin.
          </p>
        ) : (
          <ul className="divide-y divide-border/50">
            {shown.map((w) => (
              <li key={w.hevyId} className="flex flex-col gap-2 py-2.5 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="font-medium truncate">{w.title ?? "Workout"}</span>
                    <span className="text-xs text-muted-foreground tabular-nums">{dayLabel(w.workoutDate ?? w.startTime?.slice(0, 10))}</span>
                    <Badge variant="outline" className={`text-xs ${STATE_STYLE[w.state] ?? ""}`}>
                      {w.words}
                    </Badge>
                    {w.activityId && (
                      <a
                        href={`https://connect.garmin.com/modern/activity/${w.activityId}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                      >
                        Garmin <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>
                  {w.error && <p className="mt-1 text-xs text-muted-foreground break-words">{w.error}</p>}
                  {marking === w.hevyId && (
                    <form
                      className="mt-2 flex flex-wrap items-center gap-2"
                      onSubmit={(e) => {
                        e.preventDefault();
                        void act(w, "mark", activityInput.trim() || undefined);
                      }}
                    >
                      <input
                        value={activityInput}
                        onChange={(e) => setActivityInput(e.target.value)}
                        placeholder="Garmin activity number or link (optional)"
                        className="w-72 max-w-full rounded-md border border-border bg-background px-2 py-1 text-xs"
                      />
                      <Button type="submit" size="sm" className="h-7 text-xs" disabled={busy === w.hevyId}>
                        Save
                      </Button>
                      <Button type="button" size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setMarking(null)}>
                        Cancel
                      </Button>
                    </form>
                  )}
                  {confirming === w.hevyId && (
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <span className="text-xs text-muted-foreground">
                        Send the workout as it is in Hevy now into the same Garmin activity? Its sets there are replaced.
                      </span>
                      <Button size="sm" className="h-7 text-xs" disabled={busy === w.hevyId} onClick={() => void act(w, "resend")}>
                        {busy === w.hevyId && <Loader2 className="h-3 w-3 mr-1 animate-spin" />}
                        Send
                      </Button>
                      <Button size="sm" variant="ghost" className="h-7 text-xs" disabled={busy === w.hevyId} onClick={() => setConfirming(null)}>
                        Cancel
                      </Button>
                    </div>
                  )}
                </div>
                {w.actions.length > 0 && marking !== w.hevyId && confirming !== w.hevyId && (
                  <div className="flex shrink-0 flex-wrap gap-1.5">
                    {w.actions.map((a) => (
                      <Button
                        key={a}
                        size="sm"
                        variant="outline"
                        className="h-7 text-xs"
                        disabled={busy === w.hevyId}
                        onClick={() =>
                          a === "mark"
                            ? (setMarking(w.hevyId), setActivityInput(""))
                            : a === "resend"
                              ? setConfirming(w.hevyId)
                              : void act(w, a)
                        }
                      >
                        {busy === w.hevyId && <Loader2 className="h-3 w-3 mr-1 animate-spin" />}
                        {ACTION_WORDS[a]}
                      </Button>
                    ))}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        {message && (
          <p role="status" className="mt-2 text-xs text-muted-foreground">
            {message}
          </p>
        )}
      </CardContent>
    </Card>
  );
}

const ACTION_DONE: Record<QueueAction, string> = {
  skip: "skipped, it will not be uploaded",
  mark: "recorded as on Garmin",
  requeue: "back in the queue for the next sync",
  resend: "sent to Garmin again",
  reconcile: "found on Garmin",
};

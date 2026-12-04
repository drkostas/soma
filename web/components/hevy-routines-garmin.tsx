"use client";

import { useCallback, useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CalendarDays, ExternalLink, Loader2, X } from "lucide-react";

interface RoutineRow {
  hevyId: string;
  title: string;
  exercises: number | null;
  sets: number | null;
  supersets: number | null;
  state: "not_sent" | "on_garmin" | "changed" | "missing" | "pending" | "deleted_in_hevy";
  words: string;
  garminWorkoutId: string | null;
  dates: string[];
}

const STATE_STYLE: Record<RoutineRow["state"], string> = {
  not_sent: "border-border text-muted-foreground",
  on_garmin: "border-green-600/50 text-green-500",
  changed: "border-amber-500/50 text-amber-400",
  pending: "border-amber-500/50 text-amber-400",
  missing: "border-red-500/50 text-red-400",
  deleted_in_hevy: "border-border text-muted-foreground",
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** The weekday of a `YYYY-MM-DD` day, 0 for Sunday, read in UTC so it never shifts. */
function weekday(day: string): number {
  return new Date(`${day}T00:00:00Z`).getUTCDay();
}

/** A `YYYY-MM-DD` day as "Mon 8 Dec", built from its parts so the server and the browser agree. */
function dayLabel(day: string): string {
  const m = day.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return day;
  return `${DAYS[weekday(day)]} ${Number(m[3])} ${MONTHS[Number(m[2]) - 1]}`;
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

function shapeWords(r: RoutineRow): string {
  if (r.exercises == null || r.sets == null) return "no longer in Hevy, still on Garmin";
  const parts = [plural(r.exercises, "exercise"), plural(r.sets, "set")];
  if (r.supersets) parts.push(plural(r.supersets, "superset"));
  return parts.join(", ");
}

/**
 * The user's Hevy routines as Garmin planned workouts (#1280). Each can be sent to Garmin, sent
 * again after a change in Hevy, booked on a day or every week on that day, taken off a day, and
 * removed from Garmin. hevy2garmin's engine builds the workouts, so supersets and uniform sets read
 * on the watch as they do in Hevy.
 */
export function HevyRoutinesGarmin() {
  const [rows, setRows] = useState<RoutineRow[] | null>(null);
  const [live, setLive] = useState(true);
  const [sourceError, setSourceError] = useState<string | null>(null);
  const [today, setToday] = useState("");
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [booking, setBooking] = useState<string | null>(null);
  const [bookDate, setBookDate] = useState("");
  const [weekly, setWeekly] = useState(false);
  const [weeks, setWeeks] = useState(4);
  const [removing, setRemoving] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/connections/hevy-garmin/routines", { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "The routines did not load");
      setRows(data.routines ?? []);
      setLive(Boolean(data.live));
      setSourceError(data.error ?? null);
      setToday(data.today ?? "");
      setFailed(null);
    } catch (e) {
      setFailed(e instanceof Error ? e.message : "The routines did not load");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function post(key: string, url: string, body: Record<string, unknown>, label: string) {
    setBusy(key);
    setMessage(null);
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMessage(`${label}: ${data.error ?? "not changed"}`);
      } else {
        setBooking(null);
        setRemoving(null);
        setMessage(`${label}: ${data.message ?? "done"}`);
        await load();
      }
    } catch {
      setMessage(`${label}: not changed, the server did not answer`);
    } finally {
      setBusy(null);
    }
  }

  const act = (r: RoutineRow, body: Record<string, unknown>) =>
    post(r.hevyId, `/api/connections/hevy-garmin/routines/${encodeURIComponent(r.hevyId)}`, body, r.title);

  function openBooking(r: RoutineRow) {
    setRemoving(null);
    setBooking(r.hevyId);
    setBookDate(today);
    setWeekly(false);
    setWeeks(4);
  }

  function book(r: RoutineRow) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(bookDate)) {
      setMessage(`${r.title}: pick a day`);
      return;
    }
    void act(
      r,
      weekly
        ? { action: "schedule", start_date: bookDate, weekday: weekday(bookDate), weeks }
        : { action: "schedule", date: bookDate },
    );
  }

  const changed = (rows ?? []).filter((r) => r.state === "changed" || r.state === "pending").length;
  const missing = (rows ?? []).filter((r) => r.state === "missing").length;
  const toSend = (rows ?? []).filter((r) => r.state !== "on_garmin" && r.state !== "deleted_in_hevy").length;
  const deleted = (rows ?? []).filter((r) => r.state === "deleted_in_hevy").length;

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-accent">
              <CalendarDays className="h-5 w-5 text-accent-foreground" />
            </div>
            <div>
              <CardTitle className="text-[1rem]">Hevy routines on Garmin</CardTitle>
              <p className="text-xs text-muted-foreground mt-0.5">
                Send a routine to Garmin as a workout the watch can follow, set by set, and book it on a
                day or every week. Supersets and sets that repeat stay grouped.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {changed > 0 && (
              <Badge variant="outline" className="text-xs border-amber-500/50 text-amber-400">
                {changed} changed in Hevy
              </Badge>
            )}
            {deleted > 0 && (
              <Badge variant="outline" className="text-xs border-border text-muted-foreground">
                {deleted} deleted in Hevy
              </Badge>
            )}
            {missing > 0 && (
              <Badge variant="outline" className="text-xs border-red-500/50 text-red-400">
                {missing} deleted on Garmin
              </Badge>
            )}
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-xs"
              disabled={!live || busy !== null || toSend === 0}
              onClick={() => void post("all", "/api/connections/hevy-garmin/routines", { action: "sync_all" }, "Routines")}
            >
              {busy === "all" && <Loader2 className="h-3 w-3 mr-1 animate-spin" />}
              Send all to Garmin
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent>
        {!live && sourceError && (
          <p className="mb-2 text-xs text-amber-400">
            Hevy could not be read ({sourceError}). These are the routines as soma last stored them, and
            nothing can be sent until Hevy answers.
          </p>
        )}
        {failed ? (
          <p className="text-sm text-red-400">{failed}</p>
        ) : rows === null ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading
          </p>
        ) : rows.length === 0 ? (
          <p className="text-sm text-muted-foreground py-2">Hevy has no routines.</p>
        ) : (
          <ul className="divide-y divide-border/50">
            {rows.map((r) => {
              const inHevy = r.state !== "deleted_in_hevy";
              const onGarmin = Boolean(r.garminWorkoutId) && r.state !== "missing";
              const sendWord = r.state === "not_sent" ? "Send to Garmin" : "Send again";
              return (
                <li key={r.hevyId} className="flex flex-col gap-2 py-2.5 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <span className="font-medium truncate">{r.title}</span>
                      <span className="text-xs text-muted-foreground tabular-nums">{shapeWords(r)}</span>
                      <Badge variant="outline" className={`text-xs ${STATE_STYLE[r.state]}`}>
                        {r.words}
                      </Badge>
                      {onGarmin && (
                        <a
                          href={`https://connect.garmin.com/modern/workout/${r.garminWorkoutId}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                        >
                          Garmin <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>
                    {r.dates.length > 0 && (
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        <span className="text-xs text-muted-foreground">Booked</span>
                        {r.dates.map((d) => (
                          <span
                            key={d}
                            className="inline-flex items-center gap-1 rounded-md border border-border px-1.5 py-0.5 text-xs tabular-nums"
                          >
                            {dayLabel(d)}
                            <button
                              type="button"
                              aria-label={`Take ${r.title} off ${dayLabel(d)}`}
                              className="text-muted-foreground hover:text-foreground disabled:opacity-50"
                              disabled={busy !== null}
                              onClick={() => void act(r, { action: "unschedule", date: d })}
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                    {booking === r.hevyId && (
                      <form
                        className="mt-2 flex flex-wrap items-center gap-2"
                        onSubmit={(e) => {
                          e.preventDefault();
                          book(r);
                        }}
                      >
                        <input
                          type="date"
                          value={bookDate}
                          min={today || undefined}
                          onChange={(e) => setBookDate(e.target.value)}
                          className="rounded-md border border-border bg-background px-2 py-1 text-xs"
                        />
                        <span className="inline-flex items-center gap-1.5">
                          <label className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                            <input type="checkbox" checked={weekly} onChange={(e) => setWeekly(e.target.checked)} />
                            Every {/^\d{4}-\d{2}-\d{2}$/.test(bookDate) ? DAY_NAMES[weekday(bookDate)] : "week"} for
                          </label>
                          <input
                            type="number"
                            min={1}
                            max={52}
                            value={weeks}
                            disabled={!weekly}
                            onChange={(e) => setWeeks(Math.max(1, Math.min(52, Number(e.target.value) || 1)))}
                            className="w-14 rounded-md border border-border bg-background px-2 py-1 text-xs tabular-nums disabled:opacity-50"
                            aria-label="Number of weeks"
                          />
                          <span className="text-xs text-muted-foreground">weeks</span>
                        </span>
                        <span className="inline-flex items-center gap-2">
                          <Button type="submit" size="sm" className="h-7 text-xs" disabled={busy === r.hevyId}>
                            {busy === r.hevyId && <Loader2 className="h-3 w-3 mr-1 animate-spin" />}
                            Book
                          </Button>
                          <Button type="button" size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setBooking(null)}>
                            Cancel
                          </Button>
                        </span>
                      </form>
                    )}
                    {removing === r.hevyId && (
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <span className="text-xs text-muted-foreground">
                          Delete this routine&apos;s workout on Garmin, with every day it is booked on?
                          {inHevy ? " The routine in Hevy stays." : ""}
                        </span>
                        <Button
                          size="sm"
                          variant="destructive"
                          className="h-7 text-xs"
                          disabled={busy === r.hevyId}
                          onClick={() => void act(r, { action: "remove" })}
                        >
                          {busy === r.hevyId && <Loader2 className="h-3 w-3 mr-1 animate-spin" />}
                          Remove
                        </Button>
                        <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setRemoving(null)}>
                          Cancel
                        </Button>
                      </div>
                    )}
                  </div>
                  {booking !== r.hevyId && removing !== r.hevyId && (
                    <div className="flex shrink-0 flex-wrap gap-1.5">
                      {inHevy && r.state !== "on_garmin" && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 text-xs"
                          disabled={!live || busy !== null}
                          onClick={() => void act(r, { action: "sync" })}
                        >
                          {busy === r.hevyId && <Loader2 className="h-3 w-3 mr-1 animate-spin" />}
                          {sendWord}
                        </Button>
                      )}
                      {onGarmin && inHevy && (
                        <Button size="sm" variant="outline" className="h-7 text-xs" disabled={busy !== null} onClick={() => openBooking(r)}>
                          Book a day
                        </Button>
                      )}
                      {r.garminWorkoutId && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 text-xs"
                          disabled={busy !== null}
                          onClick={() => (setBooking(null), setRemoving(r.hevyId))}
                        >
                          Remove from Garmin
                        </Button>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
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

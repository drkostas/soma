"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel,
  AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle
} from "@/components/ui/alert-dialog";
import { Route, Plus, Trash2, ToggleLeft, ToggleRight, ArrowRight } from "lucide-react";
import { SET_TIMING_FIELDS } from "@/lib/garmin-upload-settings";

interface SyncRule {
  id: number;
  source_platform: string;
  activity_type: string;
  preprocessing: string[];
  destinations: Record<string, unknown>;
  enabled: boolean;
  priority: number;
  created_at?: string;
}

interface SyncRulesManagerProps {
  initialRules: SyncRule[];
}

const SOURCE_OPTIONS = [
  { value: "hevy", label: "Hevy" },
  { value: "garmin", label: "Garmin" },
  { value: "surfr", label: "Surfr" },
];

const ACTIVITY_TYPE_OPTIONS = [
  { value: "*", label: "All" },
  { value: "strength", label: "Strength" },
  { value: "running", label: "Running" },
  { value: "cycling", label: "Cycling" },
  { value: "kite", label: "Kite" },
];

/**
 * What happens to a gym workout the watch recorded too (#1270). The values are hevy2garmin's
 * watch strategies, and merge is its default.
 */
const WATCH_STRATEGY_OPTIONS = [
  { value: "merge", label: "Add the sets to the watch's activity" },
  { value: "replace", label: "Replace it with a full upload" },
  { value: "describe", label: "Only add notes to it" },
];

/** A Hevy rule that sends to Garmin meets the watch's own recording of the session. */
function meetsWatch(rule: SyncRule): boolean {
  return rule.source_platform === "hevy" && "garmin" in rule.destinations;
}

function watchStrategyOf(rule: SyncRule): string {
  const garmin = rule.destinations.garmin as { watch_strategy?: unknown } | undefined;
  const v = garmin?.watch_strategy;
  return typeof v === "string" && WATCH_STRATEGY_OPTIONS.some((o) => o.value === v) ? v : "merge";
}

/** hevy2garmin's defaults, shown as placeholders so an empty field says what it falls back to. */
const DEFAULT_TIMING: Record<(typeof SET_TIMING_FIELDS)[number]["key"], number> = {
  working_set_seconds: 40,
  warmup_set_seconds: 25,
  rest_between_sets_seconds: 75,
  rest_between_exercises_seconds: 120,
};

function garminOf(rule: SyncRule): Record<string, unknown> {
  const g = rule.destinations.garmin;
  return g && typeof g === "object" ? (g as Record<string, unknown>) : {};
}

/**
 * The rest of what the Hevy-to-Garmin rule says about the upload (#1278, #1279): whether the
 * workout's Hevy photos go up too, how long its sets and rests are assumed to last, and the day
 * before which no workout is uploaded. Blank timing fields use hevy2garmin's defaults, and a blank
 * start date means no limit.
 */
function GarminUploadOptions({ rule, onRule }: { rule: SyncRule; onRule: (r: SyncRule) => void }) {
  const garmin = garminOf(rule);
  const saved = (garmin.set_timing && typeof garmin.set_timing === "object" ? garmin.set_timing : {}) as Record<string, unknown>;
  const [timing, setTiming] = useState<Record<string, string>>(() =>
    Object.fromEntries(SET_TIMING_FIELDS.map((f) => [f.key, typeof saved[f.key] === "number" ? String(saved[f.key]) : ""])),
  );
  const [startDate, setStartDate] = useState(typeof garmin.start_date === "string" ? garmin.start_date : "");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const today = new Date().toISOString().slice(0, 10);

  async function patch(body: Record<string, unknown>, done: string) {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/connections/rules/${rule.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.rule) {
        onRule(data.rule);
        setMessage(done);
      } else {
        setMessage(data.error ?? "Not saved");
      }
    } catch {
      setMessage("Not saved, the server did not answer");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-2 space-y-2 pl-12 text-xs text-muted-foreground">
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={garmin.photos !== false}
          disabled={busy}
          onChange={(e) => void patch({ photos: e.target.checked }, e.target.checked ? "Photos on" : "Photos off")}
          className="h-3.5 w-3.5 accent-primary"
        />
        <span>Put the workout&apos;s Hevy photos on the Garmin activity</span>
      </label>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void patch({ set_timing: timing }, "Set timing saved");
        }}
      >
        <span className="w-full">Set timing in the uploaded workout, in seconds</span>
        {SET_TIMING_FIELDS.map((f) => (
          <label key={f.key} className="flex flex-col gap-1">
            <span>{f.label}</span>
            <input
              type="number"
              inputMode="numeric"
              min={f.min}
              max={3600}
              step={1}
              value={timing[f.key] ?? ""}
              placeholder={String(DEFAULT_TIMING[f.key])}
              onChange={(e) => setTiming((t) => ({ ...t, [f.key]: e.target.value }))}
              className="w-24 rounded-md border border-border bg-background px-2 py-1 text-xs text-foreground tabular-nums"
            />
          </label>
        ))}
        <Button type="submit" size="sm" variant="outline" disabled={busy} className="h-7 text-xs">
          Save timing
        </Button>
      </form>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void patch({ start_date: startDate }, startDate ? `Workouts before ${startDate} stay off Garmin` : "Start date cleared");
        }}
      >
        <label className="flex flex-col gap-1">
          <span>Only upload workouts from this day on</span>
          <input
            type="date"
            value={startDate}
            max={today}
            onChange={(e) => setStartDate(e.target.value)}
            className="rounded-md border border-border bg-background px-2 py-1 text-xs text-foreground tabular-nums"
          />
        </label>
        <Button type="submit" size="sm" variant="outline" disabled={busy} className="h-7 text-xs">
          Save start date
        </Button>
        {typeof garmin.start_date === "string" && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={busy}
            className="h-7 text-xs"
            onClick={() => {
              setStartDate("");
              void patch({ start_date: "" }, "Start date cleared");
            }}
          >
            Clear
          </Button>
        )}
      </form>
      {message && <p role="status">{message}</p>}
    </div>
  );
}

const DESTINATION_OPTIONS = [
  { value: "strava", label: "Strava" },
  { value: "garmin", label: "Garmin" },
  { value: "telegram", label: "Telegram" },
];

export function SyncRulesManager({ initialRules }: SyncRulesManagerProps) {
  const router = useRouter();
  const [rules, setRules] = useState<SyncRule[]>(initialRules);
  const [showForm, setShowForm] = useState(false);
  const [loading, setLoading] = useState<number | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);

  // Form state
  const [newSource, setNewSource] = useState("hevy");
  const [newActivityType, setNewActivityType] = useState("*");
  const [newDestination, setNewDestination] = useState("strava");

  async function handleToggle(rule: SyncRule) {
    setLoading(rule.id);
    try {
      const res = await fetch(`/api/connections/rules/${rule.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: !rule.enabled }),
      });
      if (res.ok) {
        const data = await res.json();
        setRules((prev) =>
          prev.map((r) => (r.id === rule.id ? { ...r, ...data.rule } : r))
        );
      }
    } catch (err) {
      console.error("Error toggling rule:", err);
    } finally {
      setLoading(null);
    }
  }

  async function handleWatchStrategy(rule: SyncRule, value: string) {
    setLoading(rule.id);
    try {
      const res = await fetch(`/api/connections/rules/${rule.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ watch_strategy: value }),
      });
      if (res.ok) {
        const data = await res.json();
        setRules((prev) => prev.map((r) => (r.id === rule.id ? { ...r, ...data.rule } : r)));
      }
    } catch (err) {
      console.error("Error saving the watch setting:", err);
    } finally {
      setLoading(null);
    }
  }

  async function handleDelete(id: number) {
    setLoading(id);
    try {
      const res = await fetch(`/api/connections/rules/${id}`, {
        method: "DELETE",
      });
      if (res.ok) {
        setRules((prev) => prev.filter((r) => r.id !== id));
      }
    } catch (err) {
      console.error("Error deleting rule:", err);
    } finally {
      setLoading(null);
    }
  }

  async function handleCreate() {
    setLoading(-1);
    try {
      const res = await fetch("/api/connections/rules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          source_platform: newSource,
          activity_type: newActivityType,
          destinations: { [newDestination]: { enabled: true } },
        }),
      });
      if (res.ok) {
        const data = await res.json();
        setRules((prev) => [...prev, data.rule]);
        setShowForm(false);
        setNewSource("hevy");
        setNewActivityType("*");
        setNewDestination("strava");
        router.refresh();
      }
    } catch (err) {
      console.error("Error creating rule:", err);
    } finally {
      setLoading(null);
    }
  }

  function getDestinationNames(destinations: Record<string, unknown>): string[] {
    return Object.keys(destinations);
  }

  return (
    <Card className="h-full flex flex-col">
      <CardHeader>
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Route className="h-5 w-5 text-primary" />
            <CardTitle className="text-[1rem]">Sync Rules</CardTitle>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setShowForm(!showForm)}
          >
            <Plus className="h-4 w-4" />
            Add Rule
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {/* Add Rule Form */}
        {showForm && (
          <div className="rounded-lg border border-border bg-accent/30 p-4 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="text-xs text-muted-foreground mb-1 block">
                  Source
                </label>
                <select
                  value={newSource}
                  onChange={(e) => setNewSource(e.target.value)}
                  className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
                >
                  {SOURCE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs text-muted-foreground mb-1 block">
                  Activity Type
                </label>
                <select
                  value={newActivityType}
                  onChange={(e) => setNewActivityType(e.target.value)}
                  className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
                >
                  {ACTIVITY_TYPE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs text-muted-foreground mb-1 block">
                  Destination
                </label>
                <select
                  value={newDestination}
                  onChange={(e) => setNewDestination(e.target.value)}
                  className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
                >
                  {DESTINATION_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setShowForm(false)}
              >
                Cancel
              </Button>
              <Button
                size="sm"
                onClick={handleCreate}
                disabled={loading === -1}
              >
                {loading === -1 ? "Creating..." : "Create Rule"}
              </Button>
            </div>
          </div>
        )}

        {/* Rules List */}
        {rules.length === 0 ? (
          <p className="text-sm text-muted-foreground text-center py-4">
            No sync rules configured yet.
          </p>
        ) : (
          <div className="space-y-2">
            {rules.map((rule) => (
              <div
                key={rule.id}
                className={`rounded-lg border px-4 py-3 transition-opacity ${
                  rule.enabled
                    ? "border-border"
                    : "border-border/50 opacity-50"
                }`}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <button
                      onClick={() => handleToggle(rule)}
                      disabled={loading === rule.id}
                      className="text-muted-foreground hover:text-foreground transition-colors min-h-[36px] min-w-[36px] flex items-center justify-center"
                      title={rule.enabled ? "Disable rule" : "Enable rule"}
                    >
                      {rule.enabled ? (
                        <ToggleRight className="h-5 w-5 text-green-500" />
                      ) : (
                        <ToggleLeft className="h-5 w-5" />
                      )}
                    </button>
                    <div className="flex items-center gap-2">
                      <Badge variant="secondary" className="capitalize text-xs">
                        {rule.source_platform}
                      </Badge>
                      {rule.activity_type !== "*" && (
                        <Badge variant="outline" className="text-xs">
                          {rule.activity_type}
                        </Badge>
                      )}
                      <ArrowRight className="h-3 w-3 text-muted-foreground" />
                      {getDestinationNames(rule.destinations).map((dest) => (
                        <Badge key={dest} variant="secondary" className="capitalize text-xs">
                          {dest}
                        </Badge>
                      ))}
                    </div>
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => setConfirmDeleteId(rule.id)}
                    className="text-muted-foreground hover:text-destructive"
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
                {meetsWatch(rule) && (
                  <label className="mt-2 flex flex-wrap items-center gap-2 pl-12 text-xs text-muted-foreground">
                    <span>If your watch recorded the workout too</span>
                    <select
                      value={watchStrategyOf(rule)}
                      onChange={(e) => void handleWatchStrategy(rule, e.target.value)}
                      disabled={loading === rule.id}
                      aria-label="If your watch recorded the workout too"
                      className="rounded-md border border-border bg-background px-2 py-1 text-xs text-foreground"
                    >
                      {WATCH_STRATEGY_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {meetsWatch(rule) && (
                  <GarminUploadOptions
                    rule={rule}
                    onRule={(updated) => setRules((prev) => prev.map((r) => (r.id === updated.id ? { ...r, ...updated } : r)))}
                  />
                )}
              </div>
            ))}
          </div>
        )}
      </CardContent>

      <AlertDialog open={confirmDeleteId !== null} onOpenChange={(open: boolean) => !open && setConfirmDeleteId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete sync rule?</AlertDialogTitle>
            <AlertDialogDescription>
              This rule will be permanently removed and will no longer sync activities.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => {
                if (confirmDeleteId !== null) {
                  void handleDelete(confirmDeleteId);
                  setConfirmDeleteId(null);
                }
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

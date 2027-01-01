// web/components/playlist-run-selector.tsx
"use client";
import { Tabs } from "radix-ui";
import { useState, useEffect } from "react";
import { formatDistanceToNow } from "date-fns";
import { Trash2, CopyPlus } from "lucide-react";

interface GarminRun { activity_id: string; activity_name: string; start_time: string; distance: number; duration: number; }
interface Session { id: number; created_at: string; garmin_activity_id: string | null; spotify_playlist_url: string | null; spotify_playlist_id: string | null; song_assignments?: Record<string, unknown[]>; source_playlist_ids?: string[]; workout_name?: string | null; }
interface WorkoutPlan { id: number; name: string; sport_type: string; segments: unknown[]; total_duration_s: number; garmin_workout_id: string | null; garmin_push_status: string; created_at: string; }
interface GarminWorkout { workout_id: string; workout_name: string; sport_type: string; steps_summary: string | null; segments: unknown[]; }

interface Props {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  onSelect: (run: { type: "garmin" | "plan" | "session"; data: any; segments: any[] }) => void;
}

export default function PlaylistRunSelector({ onSelect }: Props) {
  const [garminRuns, setGarminRuns] = useState<GarminRun[]>([]);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [plans, setPlans] = useState<WorkoutPlan[]>([]);
  const [garminWorkouts, setGarminWorkouts] = useState<GarminWorkout[]>([]);
  const [search, setSearch] = useState("");

  useEffect(() => {
    const id = setTimeout(() => {
      fetch(`/api/playlist/garmin-runs?limit=50&q=${encodeURIComponent(search)}`)
        .then(r => r.json()).then(setGarminRuns).catch(() => {});
    }, 300);
    return () => clearTimeout(id);
  }, [search]);

  useEffect(() => {
    fetch("/api/playlist/sessions").then(r => r.json()).then(setSessions).catch(() => {});
    fetch("/api/playlist/workout-plans").then(r => r.json()).then(setPlans).catch(() => {});
    fetch("/api/playlist/garmin-workouts").then(r => r.json()).then(setGarminWorkouts).catch(() => {});
  }, []);

  async function selectGarminRun(run: GarminRun) {
    const data = await fetch(`/api/playlist/garmin-runs?id=${run.activity_id}`).then(r => r.json());
    onSelect({ type: "garmin", data: run, segments: data.segments ?? [] });
  }

  async function deleteSession(e: React.MouseEvent, sessionId: number) {
    e.stopPropagation();
    await fetch(`/api/playlist/sessions/${sessionId}`, { method: "DELETE" });
    setSessions(prev => prev.filter(s => s.id !== sessionId));
  }

  async function deletePlan(e: React.MouseEvent, planId: number) {
    e.stopPropagation();
    await fetch(`/api/playlist/workout-plans/${planId}`, { method: "DELETE" });
    setPlans(prev => prev.filter(p => p.id !== planId));
  }

  const totalPlans = plans.length + garminWorkouts.length;
  const ago = (at: string) => formatDistanceToNow(new Date(at), { addSuffix: true });

  return (
    <Tabs.Root defaultValue="past" className="st-part">
      <div className="st-head">
        <h2 className="st-h2">Which run?</h2>
        <Tabs.List className="st-tabs" aria-label="Where the run comes from">
          <Tabs.Trigger value="past" className="st-tab">Past runs</Tabs.Trigger>
          <Tabs.Trigger value="plans" className="st-tab">Saved plans{totalPlans > 0 && ` ${totalPlans}`}</Tabs.Trigger>
          <Tabs.Trigger value="history" className="st-tab">Playlists{sessions.length > 0 && ` ${sessions.length}`}</Tabs.Trigger>
        </Tabs.List>
      </div>

      {/* A run that already happened gives its parts to the plan */}
      <Tabs.Content value="past">
        <input type="search" placeholder="Search runs" aria-label="Search runs" value={search} onChange={e => setSearch(e.target.value)} className="st-field mb-3 w-full max-w-[420px]" />
        {garminRuns.length === 0 && <p className="st-soft py-2">No runs found{search ? ` for "${search}"` : ""}</p>}
        <div className="st-rows lg:columns-2 lg:gap-x-16">
          {garminRuns.map(run => (
            <button key={run.activity_id} type="button" onClick={() => selectGarminRun(run)} className="st-row break-inside-avoid">
              <span className="st-row-name block break-words">{run.activity_name}</span>
              <span className="st-small st-soft block">
                {(run.distance / 1000).toFixed(1)} km in {Math.round(run.duration / 60)} min, {ago(run.start_time.replace(" ", "T"))}
              </span>
            </button>
          ))}
        </div>
      </Tabs.Content>

      {/* Plans saved on this page, and structured workouts of Garmin */}
      <Tabs.Content value="plans">
        {totalPlans === 0 && <p className="st-soft max-w-[60ch] py-2">No saved plans yet. Choose a past run, change its parts and press Save plan, or sync a structured workout from Garmin.</p>}
        {garminWorkouts.length > 0 && (
          <>
            <h3 className="st-small st-soft mb-2">From Garmin Connect</h3>
            <div className="st-rows mb-6">
              {garminWorkouts.map(w => (
                <button key={w.workout_id} type="button" className="st-row"
                  onClick={() => onSelect({ type: "plan", data: { ...w, source: "garmin_workout" }, segments: (w.segments as unknown[]) ?? [] })}>
                  <span className="st-row-name block break-words">{w.workout_name}</span>
                  {w.steps_summary && <span className="st-small st-soft block break-words">{w.steps_summary}</span>}
                </button>
              ))}
            </div>
          </>
        )}
        {plans.length > 0 && (
          <>
            <h3 className="st-small st-soft mb-2">Saved here</h3>
            <div className="st-rows">
              {plans.map(p => (
                <div key={p.id} className="flex items-center gap-2">
                  <button type="button" className="st-row min-w-0 flex-1"
                    onClick={() => onSelect({ type: "plan", data: { ...p, source: "saved_plan" }, segments: (p.segments as unknown[]) ?? [] })}>
                    <span className="st-row-name block break-words">{p.name}</span>
                    <span className="st-small st-soft block">
                      {p.segments.length} {p.segments.length === 1 ? "part" : "parts"}, {Math.round(p.total_duration_s / 60)} min
                      {p.garmin_push_status === "pushed" && ", on Garmin"}
                      {p.garmin_push_status === "pending" && ", on its way to Garmin"}
                      {p.garmin_push_status === "failed" && <span style={{ color: "var(--alarm)" }}>, did not reach Garmin</span>}
                    </span>
                  </button>
                  <button type="button" className="st-icon" aria-label={`Delete the plan ${p.name}`} title="Delete" onClick={(e) => deletePlan(e, p.id)}>
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
          </>
        )}
      </Tabs.Content>

      {/* The playlists made before */}
      <Tabs.Content value="history">
        {sessions.length === 0 && <p className="st-soft py-2">No playlists yet</p>}
        <div className="st-rows">
          {sessions.map(s => {
            const totalSongs = Object.values(s.song_assignments ?? {}).reduce((n, arr) => n + (Array.isArray(arr) ? arr.length : 0), 0);
            const segments = Object.keys(s.song_assignments ?? {}).length;
            const name = s.workout_name ?? ago(s.created_at);
            return (
              <div key={s.id} className="flex items-center gap-1">
                <div className="min-w-0 flex-1">
                  <button type="button" onClick={() => onSelect({ type: "session", data: s, segments: [] })} className="st-row">
                    <span className="st-row-name block break-words">{name}</span>
                    <span className="st-small st-soft block">
                      {segments > 0 ? `${totalSongs} ${totalSongs === 1 ? "song" : "songs"} in ${segments} ${segments === 1 ? "part" : "parts"}` : "No songs"}
                      {s.workout_name && `, made ${ago(s.created_at)}`}
                    </span>
                  </button>
                  {s.spotify_playlist_url && (
                    <a href={s.spotify_playlist_url} target="_blank" rel="noopener noreferrer" className="st-link st-small -mt-1.5 inline-block pb-3">
                      Open in Spotify
                    </a>
                  )}
                </div>
                <button type="button" className="st-icon" aria-label={`Make a new playlist from ${name}`} title="Make a new one from it, the old playlist stays as it is"
                  onClick={(e) => { e.stopPropagation(); onSelect({ type: "session", data: { ...s, id: null, spotify_playlist_id: null, spotify_playlist_url: null }, segments: [] }); }}>
                  <CopyPlus className="h-4 w-4" />
                </button>
                <button type="button" className="st-icon" aria-label={`Delete ${name}`} title="Delete" onClick={(e) => deleteSession(e, s.id)}>
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            );
          })}
        </div>
      </Tabs.Content>
    </Tabs.Root>
  );
}

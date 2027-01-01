// web/components/live-dj-tab.tsx
"use client";
import { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { hrAgeTone } from "@/lib/hr-freshness";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Keyboard } from "lucide-react";
import { SourceChoice } from "./playlist-top-bar";
import { Facts, Part, Scene, SongLine } from "./stadium/scene";
import { SHEET } from "./stadium/sheet";
import { Rows, Track } from "./stadium/track";
import { exampleSession } from "@/lib/stadium/example";
import { heardAs, heartWords, liveStands, minutesSoFar, tempoWords } from "@/lib/stadium/run";
import { EMPTY } from "@/lib/stadium/track";
import DjHistoryChart, { type PlayHistoryEntry } from "./dj-history-chart";
import { timeStr } from "banister";

type OffsetMode = "pump_up" | "normal" | "wind_down";
interface QueueHistoryEntry {
  name: string;
  artist: string;
  target_bpm: number;
  track_bpm: number;
  reason: string;
  ts: number;
}
interface HrPoint {
  ts: number;
  hr: number;
  target_bpm: number | null;
}
interface DjStatus {
  state: "stopped" | "starting" | "running" | "error";
  hr?: number | null;
  hr_age_s?: number | null;
  target_bpm?: number | null;
  current_track?: string | null;
  queued_track?: string | null;
  ms_remaining?: number | null;
  no_queue_reason?: string | null;
  session_played_count?: number;
  allowed_track_count?: number | null;
  auto_detect?: boolean;
  context_name?: string | null;
  queue_history?: QueueHistoryEntry[];
  play_history?: PlayHistoryEntry[];
  hr_history?: HrPoint[];
  ts?: number;
  error?: string;
}

const DEFAULT_OFFSETS: Record<OffsetMode, number> = {
  pump_up: 12,
  normal: 0,
  wind_down: -12,
};
const OFFSET_NAMES: Record<OffsetMode, string> = {
  pump_up: "Pump up",
  normal: "Normal",
  wind_down: "Wind down",
};

/** Why a song was chosen at that moment. */
function formatReason(reason: string): string {
  if (reason === "initial") return "the first song";
  if (reason === "track_started") return "a new song had started";
  if (reason === "45s_remaining") return "the song before was ending";
  if (reason === "queued") return "";
  const m = reason.match(/^hr_shift_(\d+)_to_(\d+)$/);
  if (m) return `your heart moved the tempo from ${m[1]} to ${m[2]}`;
  return reason;
}

function msToMinSec(ms: number): string {
  return timeStr(Math.max(0, Math.floor(ms / 1000)));
}

function formatElapsed(ms: number): string {
  const s = Math.floor(ms / 1000);
  const m = Math.floor(s / 60);
  const h = Math.floor(m / 60);
  if (h > 0) return `${h} h ${m % 60} min`;
  return `${m} min ${s % 60} s`;
}

function loadArray(key: string, fallback: string[]): string[] {
  if (typeof window === "undefined") return fallback;
  const stored = localStorage.getItem(key) ?? "";
  return stored ? stored.split(",").map(s => s.trim()).filter(Boolean) : fallback;
}

export default function LiveDjTab() {
  const [hrRest, setHrRest] = useState(60);
  const [hrMax, setHrMax] = useState(190);
  const [hrRestStr, setHrRestStr] = useState("60");
  const [hrMaxStr, setHrMaxStr] = useState("190");
  const [hrFromGarmin, setHrFromGarmin] = useState(false);
  const [offsetMode, setOffsetMode] = useState<OffsetMode>(() => {
    if (typeof window === "undefined") return "normal";
    const stored = localStorage.getItem("dj_offset_mode");
    const validModes: OffsetMode[] = ["pump_up", "normal", "wind_down"];
    return (validModes.includes(stored as OffsetMode) ? stored as OffsetMode : "normal");
  });
  const [offsetValues, setOffsetValues] = useState<Record<OffsetMode, number>>(() => {
    if (typeof window === "undefined") return { ...DEFAULT_OFFSETS };
    try {
      const stored = localStorage.getItem("dj_offset_values");
      if (stored) return { ...DEFAULT_OFFSETS, ...JSON.parse(stored) } as Record<OffsetMode, number>;
    } catch {}
    return { ...DEFAULT_OFFSETS };
  });
  const [sourceMode, setSourceMode] = useState<"auto" | "manual">(() => {
    if (typeof window === "undefined") return "auto";
    return (localStorage.getItem("dj_source_mode") === "manual" ? "manual" : "auto");
  });
  const [sources, setSources] = useState<string[]>(() => loadArray("dj_sources", ["liked"]));
  const [genres, setGenres] = useState<string[]>(() => loadArray("dj_genres", []));
  const [genreThreshold, setGenreThreshold] = useState(() => {
    if (typeof window === "undefined") return 0.03;
    return parseFloat(localStorage.getItem("dj_genre_threshold") ?? "0.03") || 0.03;
  });
  const [status, setStatus] = useState<DjStatus>({ state: "stopped" });
  const [showHelp, setShowHelp] = useState(false);
  const pollRef = useRef<ReturnType<typeof setInterval> | undefined>(undefined);
  const sessionStartRef = useRef<number | null>(null);
  const isRunning = status.state === "running" || status.state === "starting";
  // The public demo plays no music, so a visitor can look at an invented run instead.
  const [example, setExample] = useState<DjStatus | null>(null);
  const shown = status.state === "stopped" && example ? example : status;

  // Moves every second, so that the minutes and the age of the last answer stay right
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  // Track session start/stop for elapsed time display
  useEffect(() => {
    if (isRunning) {
      if (sessionStartRef.current === null) {
        sessionStartRef.current = Date.now();
      }
    } else {
      sessionStartRef.current = null;
    }
  }, [isRunning]);

  // Persist settings
  useEffect(() => { localStorage.setItem("dj_offset_mode", offsetMode); }, [offsetMode]);
  useEffect(() => { localStorage.setItem("dj_offset_values", JSON.stringify(offsetValues)); }, [offsetValues]);
  useEffect(() => { localStorage.setItem("dj_source_mode", sourceMode); }, [sourceMode]);
  useEffect(() => { localStorage.setItem("dj_sources", sources.join(",")); }, [sources]);
  useEffect(() => { localStorage.setItem("dj_genres", genres.join(",")); }, [genres]);
  useEffect(() => { localStorage.setItem("dj_genre_threshold", String(genreThreshold)); }, [genreThreshold]);

  // Auto-populate HR from Garmin on mount
  useEffect(() => {
    fetch("/api/playlist/dj/hr-defaults")
      .then(r => r.json())
      .then((data: { hr_rest?: number | null; hr_max?: number | null }) => {
        if (data.hr_rest) { setHrRest(data.hr_rest); setHrRestStr(String(data.hr_rest)); }
        if (data.hr_max) { setHrMax(data.hr_max); setHrMaxStr(String(data.hr_max)); }
        if (data.hr_rest || data.hr_max) setHrFromGarmin(true);
      })
      .catch(() => {});
  }, []);

  const pollStatus = useCallback(async () => {
    try {
      const res = await fetch("/api/playlist/dj/status");
      if (!res.ok) return;
      const data = await res.json() as Partial<DjStatus>;
      if (!data.state) return;
      setStatus(data as DjStatus);
      if (data.state === "stopped") {
        clearInterval(pollRef.current);
      } else if (data.state === "error") {
        toast.error("The music has a problem", { description: data.error });
        // daemon retries automatically — keep polling
      }
    } catch {}
  }, []);

  async function handleStart() {
    try {
      const res = await fetch("/api/playlist/dj/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          hr_rest: hrRest,
          hr_max: hrMax,
          offset: offsetValues[offsetMode],
          genres: sourceMode === "auto" ? [] : genres,
          sources: sourceMode === "auto" ? ["auto"] : sources,
        }),
      });
      if (!res.ok) throw new Error("Failed to start");
      setStatus({ state: "starting" });
      clearInterval(pollRef.current);
      pollRef.current = setInterval(pollStatus, 5000);
      void pollStatus();
    } catch {
      toast.error("The music did not start");
    }
  }

  async function handleStop() {
    try {
      await fetch("/api/playlist/dj/stop", { method: "POST" });
      clearInterval(pollRef.current);
      setStatus({ state: "stopped" });
    } catch {
      toast.error("The music may still be choosing songs, try again");
    }
  }

  async function handleSkip() {
    if (!isRunning) return;
    try {
      const res = await fetch("/api/playlist/dj/skip", { method: "POST" });
      if (!res.ok) throw new Error("Failed to skip");
      toast.success("The next song starts");
      void pollStatus();
    } catch {
      toast.error("The song could not be skipped");
    }
  }

  // Keyboard shortcuts
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const tag = (document.activeElement?.tagName ?? "").toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select") return;

      switch (e.key) {
        case " ":
          e.preventDefault();
          if (isRunning) void handleStop();
          else void handleStart();
          break;
        case "n":
        case "N":
          if (isRunning) void handleSkip();
          break;
        case "ArrowRight":
          e.preventDefault();
          setOffsetValues(prev => ({
            ...prev,
            [offsetMode]: Math.min(prev[offsetMode] + 5, 30),
          }));
          break;
        case "ArrowLeft":
          e.preventDefault();
          setOffsetValues(prev => ({
            ...prev,
            [offsetMode]: Math.max(prev[offsetMode] - 5, -30),
          }));
          break;
        case "?":
          setShowHelp(h => !h);
          break;
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  // Resume polling if already running (page reload)
  useEffect(() => {
    void pollStatus().then(() => {
      setStatus(prev => {
        if (prev.state === "running" || prev.state === "starting") {
          pollRef.current = setInterval(pollStatus, 5000);
        }
        return prev;
      });
    });
    return () => clearInterval(pollRef.current);
  }, [pollStatus]);

  const history = useMemo(() => shown.play_history ?? [], [shown.play_history]);
  const lap = useMemo(() => liveStands(history), [history]);
  const playing = history.find(e => e.status === "current");
  const next = history.find(e => e.status === "queued");
  const heard = history.filter(e => e.status !== "queued");
  const live = shown.state !== "stopped";
  const soFar = live ? minutesSoFar(history, shown.hr_history ?? [], now / 1000) : null;
  const isCurrent = playing && playing.name === shown.current_track;
  const tempo = isCurrent ? tempoWords(playing.track_bpm, heardAs(playing.track_bpm, playing.target_bpm)) : null;
  // The status is some seconds old, and the song went on since then.
  const left = shown.ms_remaining != null ? shown.ms_remaining - (shown.ts ? Math.max(0, now - shown.ts * 1000) : 0) : null;
  const nextBpm = next ? heardAs(next.track_bpm, next.target_bpm) : null;

  const title = !live
    ? "Nothing plays yet"
    : shown.state === "error"
      ? "The music has a problem"
      : shown.current_track ?? (shown.state === "starting" ? "Starting…" : "Spotify is quiet");

  const quiet =
    shown.no_queue_reason === "no_hr" ? "A song is chosen as soon as your watch sends your heart rate"
    : shown.no_queue_reason === "no_candidates" ? `No song fits ${shown.target_bpm ?? "this"} beats a minute. Choose more sources or genres`
    : shown.no_queue_reason === "already_queued" || !shown.no_queue_reason ? null
    : shown.no_queue_reason;

  const matches = heard.filter(e => e.track_bpm && e.target_bpm).map(e => 100 - (Math.abs(e.track_bpm! - e.target_bpm!) / e.target_bpm!) * 100);
  const hearts = (shown.hr_history ?? []).map(p => p.hr).filter(h => h > 0);
  const polled = shown.ts ? Math.max(0, Math.floor(now / 1000 - shown.ts)) : null;
  const started = sessionStartRef.current;
  const source = shown.auto_detect
    ? shown.context_name
      ? `${shown.context_name}${shown.allowed_track_count != null ? `, ${shown.allowed_track_count} songs` : ""}`
      : "Play something on Spotify, and the songs come from there"
    : shown.allowed_track_count != null ? `${shown.allowed_track_count} songs of your sources` : null;
  const about: Array<[string, React.ReactNode]> = [];
  if (shown.target_bpm) about.push(["Your heart asks for", `${shown.target_bpm} beats a minute`]);
  if (hearts.length) about.push(["Your heart was between", `${Math.min(...hearts)} and ${Math.max(...hearts)}`]);
  if (matches.length) about.push(["The songs met the tempo", `${Math.round(matches.reduce((a, b) => a + b, 0) / matches.length)}%`]);
  if (source) about.push(["Songs come from", source]);
  if (!example && started !== null) about.push(["On this page for", formatElapsed(now - started)]);
  if (!example && polled !== null) about.push(["Last answer", polled < 60 ? `${polled} s ago` : `${Math.floor(polled / 60)} min ago`]);

  const sign = (n: number) => (n > 0 ? `+${n}` : String(n));
  const heartField = (id: string, label: string, value: string, setValue: (v: string) => void, [min, max, fallback]: [number, number, number], set: (n: number) => void) => (
    <div>
      <label htmlFor={id} className="st-small mb-1.5 block">{label}</label>
      <input
        id={id}
        type="number"
        min={min}
        max={max}
        step={1}
        value={value}
        onChange={e => setValue(e.target.value)}
        onBlur={e => {
          const v = Math.max(min, Math.min(max, parseInt(e.target.value, 10) || fallback));
          set(v);
          setValue(String(v));
        }}
        disabled={isRunning}
        className="st-field w-24"
      />
    </div>
  );

  return (
    <>
      <Scene
        title={title}
        under={
          shown.state === "error" ? (
            <>{shown.error ? `${shown.error}. ` : ""}It tries again by itself</>
          ) : live ? (
            <>
              {tempo && `${tempo}. `}
              <span data-testid="dj-hr" data-hr-age-s={shown.hr_age_s ?? ""} data-hr-tone={hrAgeTone(shown.hr_age_s)} style={hrAgeTone(shown.hr_age_s) === "fresh" ? undefined : { color: "var(--alarm)" }}>
                {heartWords(shown.hr, shown.hr_age_s)}
              </span>
            </>
          ) : (
            "Start it, and every song follows your heart"
          )
        }
        picture={
          <Track
            stands={lap.stands.length ? lap.stands : EMPTY}
            middle={soFar ? { big: String(soFar.minutes), small: soFar.more ? "minutes or more" : soFar.minutes === 1 ? "minute so far" : "minutes so far" } : undefined}
            label={lap.stands.length ? `The songs of this run on a lap of ${lap.minutes} minutes` : "An empty track"}
          />
        }
      />
      <div className="st-floor st-edge">
        {live ? (
          <SongLine over={example === shown ? "An example run with invented songs. Next song" : "Next song"} name={shown.queued_track ?? "Not chosen yet"} under={quiet}>
            {example === shown ? (
              <button type="button" className="st-quiet" onClick={() => setExample(null)}>Close the example</button>
            ) : (
              <>
                <button type="button" className="st-btn" onClick={handleSkip} disabled={!isRunning}>Skip</button>
                <button type="button" className="st-quiet" onClick={handleStop}>Stop</button>
              </>
            )}
          </SongLine>
        ) : (
          <SongLine name="Run with live music" under="It reads your heart from Garmin and puts the songs that fit into your Spotify queue">
            <button type="button" className="st-btn" onClick={handleStart}>Start</button>
            {process.env.NEXT_PUBLIC_IS_DEMO === "true" && (
              <button type="button" className="st-quiet" onClick={() => setExample(exampleSession(Date.now() / 1000))}>See an example</button>
            )}
          </SongLine>
        )}
        {live && (
          <Facts
            facts={[
              ["Song", heard.length ? `${heard.length}${history.length >= 20 ? " or more" : ""}` : "–"],
              ["Time left", left != null ? msToMinSec(left) : "–"],
              ["Next tempo", nextBpm ?? "–"],
            ]}
          />
        )}

        {live && (history.length > 0 || (shown.hr_history?.length ?? 0) > 0) && (
          <Part title="Your heart and the songs">
            <DjHistoryChart hrHistory={shown.hr_history ?? []} playHistory={history} />
          </Part>
        )}

        <div className={live ? "st-columns" : undefined}>
          {live && about.length > 0 && (
            <Part title="This run">
              <dl className="st-rows">
                {about.map(([name, value]) => (
                  <div key={name} className="flex items-baseline justify-between gap-5 py-2.5">
                    <dt className="shrink-0">{name}</dt>
                    <dd className="min-w-0 break-words text-right font-semibold">{value}</dd>
                  </div>
                ))}
              </dl>
            </Part>
          )}
          {live && shown.queue_history && shown.queue_history.length > 0 && (
            <Part title="Songs it chose">
              <div className="st-rows">
                {[...shown.queue_history].reverse().map((entry, i) => (
                  <div key={i} className="flex items-center gap-3 py-2">
                    <Rows bpm={heardAs(entry.track_bpm, entry.target_bpm)} />
                    <div className="min-w-0 flex-1">
                      <div className="st-row-name break-words">{entry.name}</div>
                      <div className="st-small st-soft break-words">{[entry.artist, formatReason(entry.reason)].filter(Boolean).join(", ")}</div>
                    </div>
                    <div className="st-small shrink-0 text-right">
                      <div>{entry.track_bpm} bpm</div>
                      <div className="st-soft">wanted {entry.target_bpm}</div>
                    </div>
                  </div>
                ))}
              </div>
            </Part>
          )}
        </div>

        <Part
          title="How it chooses"
          side={
            isRunning ? (
              <span className="st-small st-soft">Stop the music to change this</span>
            ) : (
              <button type="button" className="st-icon st-keys" onClick={() => setShowHelp(true)} title="Keys (?)" aria-label="Keys">
                <Keyboard className="h-5 w-5" />
              </button>
            )
          }
        >
          <div className="grid gap-x-16 gap-y-8 lg:grid-cols-3">
            <div>
              <h3 className="st-row-name mb-2">Your heart</h3>
              <div className="flex gap-4">
                {heartField("dj-hr-rest", "At rest", hrRestStr, setHrRestStr, [30, 100, 60], setHrRest)}
                {heartField("dj-hr-max", "At its fastest", hrMaxStr, setHrMaxStr, [140, 220, 190], setHrMax)}
              </div>
              {hrFromGarmin && <p className="st-small st-soft mt-2">Both come from Garmin</p>}
            </div>

            <div>
              <h3 className="st-row-name mb-2">How hard it pushes</h3>
              <div className="st-choice">
                {(["wind_down", "normal", "pump_up"] as OffsetMode[]).map(mode => (
                  <button key={mode} type="button" onClick={() => setOffsetMode(mode)} disabled={isRunning} aria-pressed={offsetMode === mode}>
                    {OFFSET_NAMES[mode]} {offsetValues[mode] !== 0 && sign(offsetValues[mode])}
                  </button>
                ))}
              </div>
              {!isRunning && (
                <>
                  <input
                    type="range"
                    min={offsetMode === "wind_down" ? -30 : offsetMode === "pump_up" ? 0 : -15}
                    max={offsetMode === "wind_down" ? 0 : offsetMode === "pump_up" ? 30 : 15}
                    step={1}
                    value={offsetValues[offsetMode]}
                    onChange={e => setOffsetValues(prev => ({ ...prev, [offsetMode]: Number(e.target.value) }))}
                    aria-label={`Beats for ${OFFSET_NAMES[offsetMode]}`}
                    className="mt-5 w-full"
                  />
                  <p className="st-small mt-1 flex flex-wrap justify-between gap-x-4">
                    <span>{offsetValues[offsetMode] === 0 ? "The tempo of your heart" : `${Math.abs(offsetValues[offsetMode])} beats ${offsetValues[offsetMode] > 0 ? "faster" : "slower"} than your heart asks`}</span>
                    {offsetValues[offsetMode] !== DEFAULT_OFFSETS[offsetMode] && (
                      <button type="button" className="st-link" onClick={() => setOffsetValues(prev => ({ ...prev, [offsetMode]: DEFAULT_OFFSETS[offsetMode] }))}>
                        Back to {sign(DEFAULT_OFFSETS[offsetMode])}
                      </button>
                    )}
                  </p>
                </>
              )}
            </div>

            <div>
              <h3 className="st-row-name mb-2">Where songs come from</h3>
              <div className="st-choice">
                {(["auto", "manual"] as const).map(mode => (
                  <button key={mode} type="button" onClick={() => setSourceMode(mode)} disabled={isRunning} aria-pressed={sourceMode === mode}>
                    {mode === "auto" ? "What plays on Spotify" : "My choice"}
                  </button>
                ))}
              </div>
              {sourceMode === "auto" ? (
                <p className="st-small st-soft mt-3">Play any playlist or album on Spotify, and the songs are chosen from it</p>
              ) : (
                <div className="mt-3 flex flex-wrap gap-2.5">
                  <SourceChoice sources={sources} onSourcesChange={setSources} genres={genres} onGenresChange={setGenres} genreThreshold={genreThreshold} onThresholdChange={setGenreThreshold} disabled={isRunning} />
                </div>
              )}
            </div>
          </div>
        </Part>
      </div>

      <Dialog open={showHelp} onOpenChange={setShowHelp}>
        <DialogContent className={`${SHEET} max-w-[min(24rem,calc(100vw-24px))]`}>
          <DialogHeader>
            <DialogTitle className="st-h2">Keys</DialogTitle>
            <DialogDescription>They work while no field is open.</DialogDescription>
          </DialogHeader>
          <dl className="st-rows">
            {([
              ["Space", "Start or stop the music"],
              ["N", "Skip this song"],
              ["←", "5 beats slower"],
              ["→", "5 beats faster"],
              ["?", "Show or hide the keys"],
            ] as const).map(([key, label]) => (
              <div key={key} className="flex items-baseline justify-between gap-4 py-2">
                <dt>{label}</dt>
                <dd className="shrink-0 font-semibold">{key}</dd>
              </div>
            ))}
          </dl>
        </DialogContent>
      </Dialog>
    </>
  );
}

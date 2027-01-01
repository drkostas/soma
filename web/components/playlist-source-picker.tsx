// web/components/playlist-source-picker.tsx
"use client";
import { useEffect, useState } from "react";
import { Checkbox } from "@/components/ui/checkbox";

interface SpotifyPlaylist { id: string; name: string; tracks: number; }
interface LibraryStatus { total_tracks: number; tracks_with_bpm: number; }
interface SourceEntry { id: string; name: string; tracks?: number; }

interface Props {
  selected: string[];
  onChange: (v: string[]) => void;
}

function formatRateLimitError(msg: string): string {
  const match = msg.match(/rate-limited for (\d+) min/i);
  if (!match) return msg;
  const mins = parseInt(match[1], 10);
  const until = new Date(Date.now() + mins * 60 * 1000);
  const timeStr = until.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const dateStr = until.toLocaleDateString([], { month: "short", day: "numeric" });
  const sameDay = until.toDateString() === new Date().toDateString();
  return `Spotify asks us to wait, try again after ${sameDay ? timeStr : `${dateStr} at ${timeStr}`}`;
}

export default function PlaylistSourcePicker({ selected, onChange }: Props) {
  const [playlists, setPlaylists] = useState<SpotifyPlaylist[]>([]);
  const [loadingPlaylists, setLoadingPlaylists] = useState(true);
  const [libraryStatus, setLibraryStatus] = useState<LibraryStatus | null>(null);
  const [analysing, setAnalysing] = useState(false);
  const [progress, setProgress] = useState<{ stage: string; pct: number } | null>(null);
  const [search, setSearch] = useState("");

  useEffect(() => {
    fetch("/api/playlist/spotify/playlists")
      .then(r => r.json())
      .then(setPlaylists)
      .catch(() => {})
      .finally(() => setLoadingPlaylists(false));
    fetch("/api/playlist/spotify/library").then(r => r.json()).then(setLibraryStatus).catch(() => {});
  }, []);

  const allSources: SourceEntry[] = [{ id: "liked", name: "Liked Songs", tracks: libraryStatus?.total_tracks }, ...playlists];
  const q = search.trim().toLowerCase();
  const sources = q ? allSources.filter(s => s.name.toLowerCase().includes(q)) : allSources;

  function toggle(id: string) {
    onChange(selected.includes(id) ? selected.filter(s => s !== id) : [...selected, id]);
  }

  async function handleAnalyse() {
    setAnalysing(true);
    setProgress({ stage: "Starting…", pct: 0 });
    try {
      const res = await fetch("/api/playlist/spotify/library", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ source_ids: selected }),
      });
      if (!res.body) throw new Error("No response body");
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const parts = buf.split("\n\n");
        buf = parts.pop() ?? "";
        for (const part of parts) {
          const lines = part.trim().split("\n");
          const eventLine = lines.find((l) => l.startsWith("event: "));
          const dataLine = lines.find((l) => l.startsWith("data: "));
          if (!eventLine || !dataLine) continue;
          const evt = eventLine.slice(7).trim();
          const data = JSON.parse(dataLine.slice(6));
          if (evt === "progress") {
            setProgress({ stage: data.stage, pct: data.pct });
          } else if (evt === "done") {
            setProgress({ stage: `Done, ${data.new} new songs read`, pct: 100 });
            const status = await fetch("/api/playlist/spotify/library").then(r => r.json());
            setLibraryStatus(status);
          } else if (evt === "error") {
            setProgress({ stage: formatRateLimitError(data.message), pct: 0 });
          }
        }
      }
    } catch (err) {
      setProgress({ stage: `Error: ${String(err)}`, pct: 0 });
    } finally {
      setAnalysing(false);
    }
  }

  const bpmWithData = libraryStatus ? Number(libraryStatus.tracks_with_bpm) : 0;
  const bpmTotal = libraryStatus ? Number(libraryStatus.total_tracks) : 0;
  const bpmPct = bpmTotal > 0 ? Math.round((bpmWithData / bpmTotal) * 100) : 0;
  const needsAnalysis = libraryStatus && bpmWithData === 0;

  return (
    <div className="space-y-3">
      <h2 className="st-row-name">Songs come from</h2>
      <input type="search" placeholder="Search playlists" aria-label="Search playlists" value={search} onChange={e => setSearch(e.target.value)} className="st-field w-full" />
      <div className="max-h-56 overflow-y-auto">
        {loadingPlaylists && playlists.length === 0 ? (
          <p className="st-small st-soft py-2">Loading your playlists…</p>
        ) : (
          sources.map(s => (
            <label key={s.id} className="flex min-h-10 cursor-pointer items-center gap-3 py-1.5">
              <Checkbox checked={selected.includes(s.id)} onCheckedChange={() => toggle(s.id)} />
              <span className="min-w-0 flex-1 break-words">{s.name}</span>
              {s.tracks != null && <span className="st-small st-soft">{Number(s.tracks).toLocaleString("en-US")}</span>}
            </label>
          ))
        )}
      </div>

      <div className="space-y-2.5 border-t pt-3">
        <p className="st-small">
          {libraryStatus
            ? needsAnalysis
              ? "No song has a tempo yet. Read the library, then songs can be matched"
              : `${bpmPct}% of the songs have a tempo (${bpmWithData.toLocaleString("en-US")} of ${bpmTotal.toLocaleString("en-US")})`
            : "Loading your library…"}
        </p>
        <button type="button" className="st-quiet st-low w-full" disabled={analysing} onClick={handleAnalyse}>
          {analysing ? "Reading…" : "Read the library again"}
        </button>
      </div>

      {progress && (
        <div role="status">
          <div className="st-small mb-1.5 flex justify-between gap-3">
            <span className="min-w-0 break-words">{progress.stage}</span>
            {progress.pct > 0 && <span className="shrink-0">{progress.pct}%</span>}
          </div>
          {progress.pct > 0 && (
            <div className="st-bar">
              <div style={{ width: `${progress.pct}%`, transition: "width .3s" }} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

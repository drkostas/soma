"use client";
import { useMemo, useState } from "react";
import { Facts, Part, Scene, SongLine } from "@/components/stadium/scene";
import { Track } from "@/components/stadium/track";
import { EXAMPLE, EXAMPLE_MINUTES, exampleSong } from "@/lib/stadium/example";

interface Props {
  spotifyConnected: boolean;
  libraryAnalysed: boolean;
  onLibraryAnalysed: () => void;
}

export default function PlaylistOnboarding({
  spotifyConnected,
  libraryAnalysed,
  onLibraryAnalysed,
}: Props) {
  const [analysing, setAnalysing] = useState(false);
  const [progress, setProgress] = useState<{ stage: string; pct: number } | null>(null);
  const [picked, setPicked] = useState("Copper Wire");
  const stands = useMemo(() => EXAMPLE.map((s) => (s.key === picked ? { ...s, state: "mark" as const } : s)), [picked]);
  const song = exampleSong(picked);

  async function handleAnalyse() {
    setAnalysing(true);
    setProgress({ stage: "Starting…", pct: 0 });
    try {
      const res = await fetch("/api/playlist/spotify/library", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ source_ids: ["liked"] }),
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
          const event = eventLine.slice(7).trim();
          const data = JSON.parse(dataLine.slice(6));
          if (event === "progress") {
            setProgress({ stage: data.stage, pct: data.pct });
          } else if (event === "done") {
            setProgress({ stage: `Done, ${data.new} songs read and ${data.cached} known before`, pct: 100 });
            onLibraryAnalysed();
          } else if (event === "error") {
            setProgress({ stage: `Error: ${data.message}`, pct: 0 });
          }
        }
      }
    } catch (err) {
      setProgress({ stage: `Error: ${String(err)}`, pct: 0 });
    } finally {
      setAnalysing(false);
    }
  }

  const steps = [
    {
      label: "Connect Spotify",
      why: "The songs come from your own library, and the finished playlist goes back to it",
      done: spotifyConnected,
      locked: false,
      action: (
        <a className="st-btn" href="/api/playlist/spotify/auth?return_to=/playlist">
          Connect
        </a>
      ),
    },
    {
      label: "Read your library",
      why: "Every song gets its tempo, so that it can be put where you run at that tempo",
      done: libraryAnalysed,
      locked: !spotifyConnected,
      action: (
        <button type="button" className="st-btn" onClick={handleAnalyse} disabled={analysing}>
          {analysing ? "Reading…" : "Read it"}
        </button>
      ),
    },
  ];

  return (
    <>
      <Scene
        title="Plan a run"
        under="One lap is the whole run, and every song is a stand. The faster the song, the higher it stands"
        picture={<Track stands={stands} middle={{ big: String(EXAMPLE_MINUTES), small: "minutes to run" }} label="An example run with twelve invented songs" onPick={setPicked} />}
      />
      <div className="st-floor st-edge">
        {song && <SongLine over="From an example run with invented songs" name={song.name} under={`${song.bpm} beats a minute`} />}
        <Facts
          facts={[
            ["Length", `${EXAMPLE_MINUTES} min`],
            ["Songs", EXAMPLE.length],
            ["Fastest", Math.max(...EXAMPLE.map((s) => s.bpm ?? 0))],
          ]}
        />
        <Part title="Before your first run" className="max-w-[860px]">
          <ol className="st-rows">
            {steps.map((step) => (
              <li key={step.label} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 py-4">
                <div className="min-w-0 flex-[1_1_14rem]">
                  <div className="st-row-name">{step.label}</div>
                  <div className="st-small st-soft">{step.why}</div>
                </div>
                {step.done ? <span className="st-small">Done</span> : step.locked ? <span className="st-small st-soft">After Spotify</span> : step.action}
              </li>
            ))}
          </ol>
          {/* Shown while the library is read, and after it */}
          {progress && (
            <div className="mt-5" role="status">
              <div className="st-small mb-2 flex items-center justify-between gap-4">
                <span className="min-w-0 break-words">{progress.stage}</span>
                <span className="shrink-0">{progress.pct}%</span>
              </div>
              <div className="st-bar">
                <div style={{ width: `${progress.pct}%`, transition: "width .4s ease-out" }} />
              </div>
              {!analysing && progress.pct < 100 && <p className="st-small st-soft mt-2">What was read is kept. Press the button again to go on.</p>}
            </div>
          )}
        </Part>
      </div>
    </>
  );
}

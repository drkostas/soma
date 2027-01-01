// web/components/song-card.tsx
"use client";
import { useState } from "react";
import { X, Zap } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Rows } from "./stadium/track";

export interface SongData {
  track_id: string; name: string; artist_name: string;
  tempo: number; energy: number; duration_ms: number;
  genres?: string[];
  is_skip?: boolean; is_half_time?: boolean; has_genre_warning?: boolean;
  preview_url?: string | null;
}

interface Props {
  song: SongData;
  onExclude: () => void;
  onPreview: () => void;
  playing?: boolean;
  onAddToPumpUp?: () => void;
  onReplace?: (newSong: SongData) => void;
}

function Hint({ word, children }: { word: string; children: React.ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button type="button" className="st-link decoration-dotted" onClick={e => e.stopPropagation()}>{word}</button>
      </TooltipTrigger>
      <TooltipContent side="top" className="max-w-xs text-sm">{children}</TooltipContent>
    </Tooltip>
  );
}

/** A song of a part, as one row. A song from the list of alternatives can be dropped on it. */
export default function SongCard({ song, onExclude, onPreview, playing, onAddToPumpUp, onReplace }: Props) {
  const [isDragOver, setIsDragOver] = useState(false);
  const length = song.duration_ms > 0 ? `${Math.floor(song.duration_ms / 60000)}:${String(Math.floor((song.duration_ms % 60000) / 1000)).padStart(2, "0")}` : null;
  const felt = song.is_half_time ? song.tempo * 2 : song.tempo;

  return (
    <div
      className="flex items-center gap-3 py-2"
      style={isDragOver ? { outline: "3px solid var(--now)" } : undefined}
      onDragOver={e => { if (onReplace) { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; setIsDragOver(true); } }}
      onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setIsDragOver(false); }}
      onDrop={e => {
        e.preventDefault();
        setIsDragOver(false);
        if (!onReplace) return;
        try { onReplace(JSON.parse(e.dataTransfer.getData("application/soma-song")) as SongData); }
        catch {}
      }}
    >
      <Rows bpm={felt > 0 ? felt : null} />
      <div className="min-w-0 flex-1">
        <button type="button" onClick={onPreview} className="block w-full cursor-pointer text-left hover:underline" aria-label={`Hear ${song.name}`}>
          <span className="st-row-name break-words" style={playing ? { color: "var(--now)" } : undefined}>{song.name}</span>
        </button>
        <div className="st-small st-soft flex flex-wrap gap-x-3">
          <span className="min-w-0 break-words">{song.artist_name}</span>
          {song.is_skip && (
            <Hint word="Skip this one">
              Start this song before the part ends. Skip it when your watch vibrates, and the music of the next part starts at once.
            </Hint>
          )}
          {song.is_half_time && (
            <Hint word="Half tempo">
              This song has {song.tempo.toFixed(0)} beats a minute but feels like {felt.toFixed(0)}, because your feet land twice on every beat.
            </Hint>
          )}
          {song.has_genre_warning && <Hint word="Other genre">It was placed before you chose these genres</Hint>}
        </div>
      </div>
      <div className="st-small shrink-0 text-right">
        {song.tempo > 0 && <div>{song.tempo.toFixed(0)} bpm</div>}
        <div className="st-soft" title={`Energy ${Math.round(song.energy * 100)} of 100`}>{length ?? `energy ${Math.round(song.energy * 100)}`}</div>
      </div>
      <div className="flex shrink-0">
        {onAddToPumpUp && (
          <button type="button" aria-label={`Add ${song.name} to the pump-up songs`} title="Add to the pump-up songs" onClick={onAddToPumpUp} className="st-icon">
            <Zap className="h-4 w-4" />
          </button>
        )}
        <button type="button" aria-label={`Take out ${song.name}`} title="Take it out" onClick={onExclude} className="st-icon">
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

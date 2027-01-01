// web/components/playlist-genre-picker.tsx
"use client";
import { useEffect, useState } from "react";
import { Slider } from "@/components/ui/slider";

interface Props {
  selected: string[];
  onChange: (v: string[]) => void;
  threshold: number;
  onThresholdChange: (v: number) => void;
}

export default function PlaylistGenrePicker({ selected, onChange, threshold, onThresholdChange }: Props) {
  const [genres, setGenres] = useState<Array<{genre: string; count: string}>>([]);
  const [total, setTotal] = useState(1);

  useEffect(() => {
    fetch("/api/playlist/genres").then(r => r.json()).then(d => { setGenres(d.genres ?? []); setTotal(Number(d.total ?? 1)); }).catch(() => {});
  }, []);

  const visible = genres.filter(g => parseInt(g.count) / total >= threshold);

  function toggle(genre: string) {
    onChange(selected.includes(genre) ? selected.filter(g => g !== genre) : [...selected, genre]);
  }

  return (
    <div className="space-y-3">
      <div>
        <div className="st-small mb-2 flex justify-between gap-4">
          <span>Genres with at least</span>
          <span>{(threshold * 100).toFixed(0)}% of your songs</span>
        </div>
        <Slider min={1} max={10} step={1} value={[threshold * 100]} onValueChange={([v]) => onThresholdChange(v / 100)} aria-label="Smallest share of a genre" />
      </div>
      {genres.length === 0 && <p className="st-small st-soft">Read your library first, then you can choose genres here</p>}
      <div className="st-choice max-h-64 overflow-y-auto">
        {visible.map(g => (
          <button key={g.genre} type="button" aria-pressed={selected.includes(g.genre)} onClick={() => toggle(g.genre)}>
            {g.genre} {g.count}
          </button>
        ))}
      </div>
    </div>
  );
}

// web/components/song-alternatives-strip.tsx
"use client";
import { motion, AnimatePresence } from "motion/react";
import { Play, Plus, ChevronRight, ChevronLeft } from "lucide-react";
import { useState, useEffect, useRef, useMemo } from "react";
import { SongData } from "./song-card";
import { alternativesOrder, availableAlternatives, newSeed } from "@/lib/alternatives-order";

interface Props {
  segmentConfig: {
    bpm_min: number; bpm_max: number; bpm_tolerance: number;
    valence_min: number; valence_max: number; min_energy: number;
    genres: string[];
  };
  placedIds: Set<string>;
  excludedIds: Set<string>;
  onPreview: (song: SongData) => void;
  onPlace: (song: SongData) => void;
}

const PAGE_SIZE = 12;

export default function SongAlternativesStrip({ segmentConfig, placedIds, excludedIds, onPreview, onPlace }: Props) {
  const [pool, setPool] = useState<SongData[]>([]);
  const [seed, setSeed] = useState(0);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [previewUrls, setPreviewUrls] = useState<Record<string, string | null>>({});
  const [loading, setLoading] = useState(true);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const stripRef = useRef<HTMLDivElement>(null);
  const [showRightFade, setShowRightFade] = useState(false);
  const [showLeftFade, setShowLeftFade] = useState(false);

  // Fetch the pool when the segment's settings change, and give it a fresh order. Placing or
  // skipping a song does not fetch again: the song only drops out of the order below, so the songs
  // on screen stay where they are (#1287).
  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(async () => {
      setLoading(true);
      const params = new URLSearchParams({
        bpm_min: segmentConfig.bpm_min.toString(),
        bpm_max: segmentConfig.bpm_max.toString(),
        bpm_tol: segmentConfig.bpm_tolerance.toString(),
        energy_min: (segmentConfig.min_energy - 0.2).toString(),
        valence_min: segmentConfig.valence_min.toString(),
        valence_max: segmentConfig.valence_max.toString(),
        half_time: "true",
        exclude: [...placedIds, ...excludedIds].join(","),
        ...(segmentConfig.genres.length > 0 ? { genres: segmentConfig.genres.join(",") } : {}),
      });
      try {
        const data = await fetch(`/api/playlist/tracks?${params}`).then(r => r.json());
        setPool(Array.isArray(data) ? data : []);
        setSeed(newSeed());
        setVisibleCount(PAGE_SIZE);
        setPreviewUrls({});
      } catch {
        // ignore fetch errors
      }
      setLoading(false);
    }, 400);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(segmentConfig)]);

  // Artist-spread order derived from the pool and the seed, without the placed and skipped songs.
  const order = useMemo(() => alternativesOrder(pool, seed), [pool, seed]);
  const available = useMemo(() => availableAlternatives(order, placedIds, excludedIds), [order, placedIds, excludedIds]);

  // Prefetch preview URLs for currently visible songs
  useEffect(() => {
    const visible = available.slice(0, visibleCount);
    const unfetched = visible.filter(s => !(s.track_id in previewUrls));
    if (!unfetched.length) return;
    const ids = unfetched.map(s => s.track_id).join(",");
    fetch(`/api/playlist/spotify/preview?ids=${ids}`)
      .then(r => r.json())
      .then((map: Record<string, string | null>) => setPreviewUrls(prev => ({ ...prev, ...map })))
      .catch(() => {});
  }, [available, visibleCount]); // eslint-disable-line react-hooks/exhaustive-deps

  // Scroll handler: show fade indicator + load more on reaching end
  useEffect(() => {
    const el = stripRef.current;
    if (!el) return;
    const check = () => {
      const atEnd = el.scrollLeft >= el.scrollWidth - el.clientWidth - 10;
      setShowRightFade(!atEnd && el.scrollWidth > el.clientWidth);
      setShowLeftFade(el.scrollLeft > 10);
      if (atEnd && visibleCount < available.length) {
        setVisibleCount(v => Math.min(v + PAGE_SIZE, available.length));
      }
    };
    check();
    el.addEventListener("scroll", check);
    return () => el.removeEventListener("scroll", check);
  }, [available, visibleCount]);

  // Merge fetched preview_url into displayed songs
  const displaySongs = available.slice(0, visibleCount).map(s => ({
    ...s,
    preview_url: s.track_id in previewUrls ? previewUrls[s.track_id] : undefined,
  }));

  return (
    <div className="relative">
      <div ref={stripRef} className="flex gap-2 overflow-x-auto scrollbar-none py-1 pr-6">
        <AnimatePresence>
          {loading ? (
            Array.from({ length: 4 }).map((_, i) => (
              <motion.div key={`sk-${i}`} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="w-40 h-14 rounded-lg bg-muted animate-pulse shrink-0" />
            ))
          ) : displaySongs.length === 0 ? (
            <motion.div key="empty" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="text-xs text-muted-foreground italic py-1 px-1 shrink-0">
              No alternatives — try widening BPM or changing genres
            </motion.div>
          ) : (
            displaySongs.map((song) => (
              <motion.div
                key={song.track_id}
                initial={{ opacity: 0, x: 20 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, scale: 0.9 }}
                className="shrink-0"
              >
                <div
                  className="w-44 rounded-lg border bg-card p-2 flex flex-col gap-1 cursor-grab active:cursor-grabbing hover:border-primary/40 hover:shadow-sm transition-all duration-150"
                  draggable
                  onDragStart={e => {
                    e.dataTransfer.setData("application/soma-song", JSON.stringify(song));
                    e.dataTransfer.effectAllowed = "copy";
                  }}
                >
                  <div className="text-xs font-medium truncate">{song.name}</div>
                  <div className="text-xs text-muted-foreground truncate">{song.artist_name}</div>
                  <div className="text-xs text-muted-foreground flex items-center gap-1">
                    {(() => {
                      const lo = segmentConfig.bpm_min - segmentConfig.bpm_tolerance;
                      const hi = segmentConfig.bpm_max + segmentConfig.bpm_tolerance;
                      const inFull = song.tempo >= lo && song.tempo <= hi;
                      const inHalf = song.tempo >= lo / 2 && song.tempo <= hi / 2;
                      return !inFull && inHalf ? (
                        <span title={`${song.tempo.toFixed(0)} BPM — half-time match at ${(song.tempo * 2).toFixed(0)} SPM`} className="border rounded px-0.5 text-[10px] leading-tight cursor-help">½</span>
                      ) : null;
                    })()}
                    {song.tempo.toFixed(0)} BPM
                  </div>
                  <div className="flex gap-1 mt-auto">
                    <button type="button" onClick={() => onPreview(song)} className="flex-1 flex items-center justify-center gap-1 text-xs border rounded hover:bg-muted py-0.5 transition-colors">
                      <Play className="w-3 h-3" /> Preview
                    </button>
                    <button type="button" onClick={() => onPlace(song)} className="flex-1 flex items-center justify-center gap-1 text-xs border rounded hover:bg-primary hover:text-primary-foreground py-0.5 transition-colors">
                      <Plus className="w-3 h-3" /> Place
                    </button>
                  </div>
                </div>
              </motion.div>
            ))
          )}
        </AnimatePresence>
      </div>
      {showLeftFade && (
        <div 
          className="absolute left-0 top-0 bottom-0 w-8 bg-gradient-to-r from-background to-transparent flex items-center justify-start pl-0.5 cursor-pointer z-10"
          onClick={() => stripRef.current?.scrollBy({ left: -300, behavior: 'smooth' })}
        >
          <ChevronLeft className="w-5 h-5 text-muted-foreground hover:text-foreground transition-colors bg-background/80 rounded-full" />
        </div>
      )}
      {showRightFade && (
        <div 
          className="absolute right-0 top-0 bottom-0 w-8 bg-gradient-to-l from-background to-transparent flex items-center justify-end pr-0.5 cursor-pointer z-10"
          onClick={() => stripRef.current?.scrollBy({ left: 300, behavior: 'smooth' })}
        >
          <ChevronRight className="w-5 h-5 text-muted-foreground hover:text-foreground transition-colors bg-background/80 rounded-full" />
        </div>
      )}
    </div>
  );
}

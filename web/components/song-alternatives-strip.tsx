// web/components/song-alternatives-strip.tsx
"use client";
import { ChevronRight, ChevronLeft } from "lucide-react";
import { useState, useEffect, useRef, useMemo } from "react";
import { SongData } from "./song-card";
import { alternativesOrder, alternativesQuery, availableAlternatives, newSeed, type PartRange } from "@/lib/alternatives-order";

interface Props {
  segmentConfig: PartRange;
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
      const params = alternativesQuery(segmentConfig, [...placedIds, ...excludedIds]);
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

  const lo = segmentConfig.bpm_min - segmentConfig.bpm_tolerance;
  const hi = segmentConfig.bpm_max + segmentConfig.bpm_tolerance;

  return (
    <div className="relative">
      <div ref={stripRef} className="flex gap-6 overflow-x-auto scrollbar-none py-1 pr-10">
        {loading ? (
          <p className="st-small st-soft">Looking for other songs…</p>
        ) : displaySongs.length === 0 ? (
          <p className="st-small st-soft">No other song fits. Widen the tempo or choose other genres</p>
        ) : (
          displaySongs.map((song) => {
            const isHalf = !(song.tempo >= lo && song.tempo <= hi) && song.tempo >= lo / 2 && song.tempo <= hi / 2;
            return (
              <div
                key={song.track_id}
                className="w-40 shrink-0 cursor-grab active:cursor-grabbing"
                draggable
                onDragStart={e => {
                  e.dataTransfer.setData("application/soma-song", JSON.stringify(song));
                  e.dataTransfer.effectAllowed = "copy";
                }}
              >
                <div className="st-small truncate font-semibold" title={song.name}>{song.name}</div>
                <div className="st-small st-soft truncate" title={song.artist_name}>{song.artist_name}</div>
                <div className="st-small st-soft" title={isHalf ? `${song.tempo.toFixed(0)} beats a minute, it feels like ${(song.tempo * 2).toFixed(0)}` : undefined}>
                  {song.tempo.toFixed(0)} bpm{isHalf && `, like ${(song.tempo * 2).toFixed(0)}`}
                </div>
                <div className="st-small mt-1 flex gap-4">
                  <button type="button" onClick={() => onPreview(song)} className="st-link min-h-9" aria-label={`Hear ${song.name}`}>Hear</button>
                  <button type="button" onClick={() => onPlace(song)} className="st-link min-h-9" aria-label={`Add ${song.name}`}>Add</button>
                </div>
              </div>
            );
          })
        )}
      </div>
      {showLeftFade && (
        <button type="button" tabIndex={-1} aria-label="Songs before" className="absolute inset-y-0 left-0 z-10 flex w-10 items-center justify-start" style={{ background: "linear-gradient(to right, var(--floor) 55%, transparent)" }}
          onClick={() => stripRef.current?.scrollBy({ left: -300, behavior: "smooth" })}>
          <ChevronLeft className="h-5 w-5" />
        </button>
      )}
      {showRightFade && (
        <button type="button" tabIndex={-1} aria-label="More songs" className="absolute inset-y-0 right-0 z-10 flex w-10 items-center justify-end" style={{ background: "linear-gradient(to left, var(--floor) 55%, transparent)" }}
          onClick={() => stripRef.current?.scrollBy({ left: 300, behavior: "smooth" })}>
          <ChevronRight className="h-5 w-5" />
        </button>
      )}
    </div>
  );
}

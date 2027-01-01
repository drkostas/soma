// web/components/song-assignment-panel.tsx
"use client";
import { Reorder } from "motion/react";
import { toast } from "sonner";
import { ChevronDown, Zap } from "lucide-react";
import SongCard, { SongData } from "./song-card";
import SongAlternativesStrip from "./song-alternatives-strip";
import { Segment, SegmentItem, RepeatGroup, BPM_DEFAULTS } from "./segment-editor";
import { partWord } from "@/lib/stadium/run";
import { useState, useMemo } from "react";

const POOL_EXHAUSTION_THRESHOLD = 3;

interface SegmentSongs {
  songs: SongData[];
  loading?: boolean;
  poolCount?: number;
  warning?: string;
}

interface Props {
  items: SegmentItem[];
  assignments: Record<number, SegmentSongs>;
  excludedIds: Set<string>;
  selectedGenres: string[];
  focusedIdx: number;
  onFocus: (idx: number) => void;
  onExclude: (segIdx: number, trackId: string) => void;
  onPlace: (segIdx: number, song: SongData) => void;
  onReplace: (segIdx: number, targetTrackId: string, newSong: SongData) => void;
  onReorder: (segIdx: number, songs: SongData[]) => void;
  onPreview: (song: SongData) => void;
  onPumpUp: (segIdx: number) => void;
  onWidenBpm: (flatIdx: number) => void;
  onAddPlaylists: (flatIdx: number) => void;
  onBankChanged?: () => void;
  playingId?: string;
}

interface SectionProps {
  seg: Segment;
  flatIdx: number;
  label?: string;
  assignment: SegmentSongs | undefined;
  excludedIds: Set<string>;
  allPlacedIds: Set<string>;
  selectedGenres: string[];
  isFocused: boolean;
  showExcluded: boolean;
  onFocus: () => void;
  onPumpUp: () => void;
  onWidenBpm: () => void;
  onAddPlaylists: () => void; // pre-bound with flatIdx by sectionProps()
  onReorder: (songs: SongData[]) => void;
  onExclude: (trackId: string) => void;
  onPlace: (song: SongData) => void;
  onReplace: (targetTrackId: string, newSong: SongData) => void;
  onPreview: (song: SongData) => void;
  onToggleExcluded: () => void;
  onBankChanged?: () => void;
  playingId?: string;
}

function SegmentSection({
  seg, flatIdx: _flatIdx, label, assignment, excludedIds, allPlacedIds, selectedGenres,
  isFocused, showExcluded, onFocus, onPumpUp, onWidenBpm, onAddPlaylists, onReorder, onExclude, onPlace, onReplace, onPreview, onToggleExcluded, onBankChanged, playingId
}: SectionProps) {
  const songs = assignment?.songs ?? [];
  const excluded = songs.filter(s => excludedIds.has(s.track_id));
  const placed = songs.filter(s => !excludedIds.has(s.track_id));
  // Compute genre warning: song has genres, user has selected genres, but none match
  const withWarning = (s: SongData): SongData => ({
    ...s,
    has_genre_warning: selectedGenres.length > 0 && (s.genres?.length ?? 0) > 0
      ? !s.genres!.some(g => selectedGenres.includes(g))
      : false,
  });
  const nonSkip = placed.filter(s => !s.is_skip).map(withWarning);
  const skipSong = placed.find(s => s.is_skip);
  const name = label ?? partWord(seg.type);
  const durationMin = Math.round(seg.duration_s / 60);

  // How much of the part has music: the length of its songs without the one to skip
  const totalPlacedMs = nonSkip.reduce((sum, s) => sum + (s.duration_ms ?? 0), 0);
  const covMin = Math.floor(totalPlacedMs / 60000);
  const covSec = Math.floor((totalPlacedMs % 60000) / 1000);
  const coveragePct = seg.duration_s > 0 ? Math.min(100, (totalPlacedMs / 1000) / seg.duration_s * 100) : 0;
  const poolCount = assignment?.poolCount;

  return (
    <div>
      <div className="flex items-center gap-2">
        <button type="button" className="min-h-12 min-w-0 flex-1 cursor-pointer text-left" aria-expanded={isFocused} onClick={onFocus}>
          <span className="st-row-name mr-3">{name}</span>
          <span className="st-small st-soft">
            {totalPlacedMs > 0 && `${covMin}:${String(covSec).padStart(2, "0")} of `}{durationMin} min, {seg.bpm_min} to {seg.bpm_max} bpm
          </span>
        </button>
        <button type="button" className="st-icon" onClick={onPumpUp} aria-label={`Put a pump-up song into ${name}`} title="Put a pump-up song here">
          <Zap className="h-4 w-4" />
        </button>
      </div>

      {totalPlacedMs > 0 && (
        <div className="st-bar mb-1" title={`${Math.round(coveragePct)}% of this part has music`}>
          <div style={{ width: `${coveragePct}%` }} />
        </div>
      )}

      {/* Too few songs fit, so the part offers the two ways out */}
      {assignment && poolCount !== undefined && poolCount < POOL_EXHAUSTION_THRESHOLD && !assignment.loading ? (
        <div className="flex flex-wrap items-center gap-2.5 py-3">
          <p className="st-small flex-[1_1_12rem]" style={{ color: "var(--alarm)" }}>{poolCount === 0 ? "No song fits here" : `Only ${poolCount} ${poolCount === 1 ? "song fits" : "songs fit"} here`}</p>
          <button type="button" onClick={onWidenBpm} className="st-quiet st-low">Widen the tempo by 15</button>
          <button type="button" onClick={onAddPlaylists} className="st-quiet st-low">Add playlists</button>
        </div>
      ) : assignment?.warning && <p className="st-small py-2" style={{ color: "var(--alarm)" }}>{assignment.warning}</p>}

      {assignment?.loading ? (
        <p className="st-soft st-waits py-4">Choosing songs…</p>
      ) : (
        <>
          <Reorder.Group
            axis="y"
            values={nonSkip}
            onReorder={(reordered) => onReorder([...reordered, ...(skipSong ? [skipSong] : [])])}
          >
            {nonSkip.map(song => (
              <Reorder.Item key={song.track_id} value={song} as="div" layout="position">
                <SongCard
                  song={song}
                  playing={playingId === song.track_id}
                  onExclude={() => onExclude(song.track_id)}
                  onPreview={() => onPreview(song)}
                  onReplace={(newSong) => onReplace(song.track_id, newSong)}
                  onAddToPumpUp={() => {
                    fetch("/api/playlist/pump-up", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ track_id: song.track_id, name: song.name, artist_name: song.artist_name, tempo: song.tempo, energy: song.energy }),
                    }).then(async r => {
                      if (!r.ok) {
                        const data = await r.json().catch(() => ({}));
                        const msg = (data as { error?: string }).error ?? "The song was not added";
                        toast.error(msg.includes("Max") ? "You have ten pump-up songs already, take one out first" : msg);
                      } else {
                        onBankChanged?.();
                        toast.success(`${song.name} is a pump-up song now`);
                      }
                    }).catch(() => { toast.error("The song was not added"); });
                  }}
                />
              </Reorder.Item>
            ))}
          </Reorder.Group>
          {skipSong && <SongCard song={skipSong} playing={playingId === skipSong.track_id} onExclude={() => onExclude(skipSong.track_id)} onPreview={() => onPreview(skipSong)} />}
        </>
      )}

      {/* Other songs that fit */}
      <div className="mt-2 border-l-2 pl-4">
        <div className="st-small mb-1">
          Others that fit
          {poolCount !== undefined && poolCount > 0 && !assignment?.loading && <span className="st-soft">, {Math.max(0, poolCount - nonSkip.length)} left of {poolCount}</span>}
        </div>
        <SongAlternativesStrip
          segmentConfig={{ bpm_min: seg.bpm_min, bpm_max: seg.bpm_max, bpm_tolerance: seg.bpm_tolerance, valence_min: seg.valence_min, valence_max: seg.valence_max, min_energy: (BPM_DEFAULTS[seg.type] ?? BPM_DEFAULTS.easy).min_energy, genres: selectedGenres }}
          placedIds={allPlacedIds}
          excludedIds={excludedIds}
          onPreview={onPreview}
          onPlace={onPlace}
        />
      </div>

      {/* The songs that the user took out */}
      {excluded.length > 0 && (
        <div className="mt-2">
          <button type="button" onClick={onToggleExcluded} aria-expanded={showExcluded} className="st-small flex min-h-10 cursor-pointer items-center gap-1">
            Taken out {excluded.length} <ChevronDown className={`h-4 w-4 ${showExcluded ? "rotate-180" : ""}`} />
          </button>
          {showExcluded && excluded.map(s => (
            <div key={s.track_id} className="st-small flex items-center gap-3">
              <span className="st-soft min-w-0 flex-1 break-words">{s.name}, {s.artist_name}</span>
              <button type="button" onClick={() => onExclude(s.track_id)} className="st-link min-h-10">Put back</button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** How many songs there are, and the way to Spotify. It stays at the bottom of the page. */
export function SaveBar({ assignments, excludedIds, onSave, saving, savedUrl }: { assignments: Record<number, SegmentSongs>; excludedIds: Set<string>; onSave: () => void; saving: boolean; savedUrl?: string }) {
  // Deduplicate by track_id for footer counts
  const uniqueSongs = useMemo(() => {
    const seen = new Map<string, SongData>();
    for (const a of Object.values(assignments)) {
      for (const s of a.songs) {
        if (!seen.has(s.track_id)) seen.set(s.track_id, s);
      }
    }
    return [...seen.values()];
  }, [assignments]);

  const totalPlaced = uniqueSongs.filter(s => !s.is_skip && !excludedIds.has(s.track_id)).length;
  const totalSkip = uniqueSongs.filter(s => s.is_skip && !excludedIds.has(s.track_id)).length;

  return (
    <div className="st-edge flex flex-wrap items-center justify-end gap-x-4 gap-y-2 py-3">
      <span className="st-small mr-auto">
        {totalPlaced} {totalPlaced === 1 ? "song" : "songs"}{totalSkip > 0 && ` and ${totalSkip} to skip`}
      </span>
      {savedUrl && (
        <a href={savedUrl} target="_blank" rel="noopener noreferrer" className="st-link st-small">Open in Spotify</a>
      )}
      <button type="button" className="st-btn" onClick={onSave} disabled={saving || totalPlaced === 0}>
        {saving ? "Saving…" : savedUrl ? "Update the playlist" : "Save to Spotify"}
      </button>
    </div>
  );
}

export default function SongAssignmentPanel({
  items, assignments, excludedIds, selectedGenres,
  focusedIdx, onFocus, onExclude, onPlace, onReplace, onReorder,
  onPreview, onPumpUp, onWidenBpm, onAddPlaylists, onBankChanged, playingId
}: Props) {
  const [showExcluded, setShowExcluded] = useState<Record<number, boolean>>({});

  const flatStarts = useMemo(() => {
    const starts: number[] = [];
    let idx = 0;
    for (const item of items) {
      starts.push(idx);
      idx += item.type === "repeat" ? item.children.length : 1;
    }
    return starts;
  }, [items]);

  const allPlacedIds = useMemo(() => new Set(
    Object.values(assignments).flatMap(a => a.songs.map(s => s.track_id))
  ), [assignments]);

  function sectionProps(seg: Segment, flatIdx: number): Omit<SectionProps, "seg" | "flatIdx" | "label"> {
    return {
      assignment: assignments[flatIdx],
      excludedIds,
      allPlacedIds,
      selectedGenres,
      isFocused: focusedIdx === flatIdx,
      showExcluded: !!showExcluded[flatIdx],
      onFocus: () => onFocus(focusedIdx === flatIdx ? -1 : flatIdx),
      onPumpUp: () => onPumpUp(flatIdx),
      onWidenBpm: () => onWidenBpm(flatIdx),
      onAddPlaylists: () => onAddPlaylists(flatIdx),
      onReorder: (songs) => onReorder(flatIdx, songs),
      onExclude: (trackId) => onExclude(flatIdx, trackId),
      onPlace: (song) => onPlace(flatIdx, song),
      onReplace: (targetTrackId, newSong) => onReplace(flatIdx, targetTrackId, newSong),
      onPreview,
      onToggleExcluded: () => setShowExcluded(p => ({ ...p, [flatIdx]: !p[flatIdx] })),
      onBankChanged,
      playingId,
    };
  }

  return (
    <div className="space-y-9">
      {items.map((item, itemIdx) => {
        const flatStart = flatStarts[itemIdx];
        if (item.type !== "repeat") {
          const seg = item as Segment;
          return (
            <div key={seg.id} style={{ opacity: focusedIdx !== -1 && focusedIdx !== flatStart ? 0.6 : 1 }}>
              <SegmentSection seg={seg} flatIdx={flatStart} {...sectionProps(seg, flatStart)} />
            </div>
          );
        }
        const group = item as RepeatGroup;
        const template = group.children.slice(0, group.template_size);
        const allShort = template.every(s => s.duration_s <= 120);
        const totalDuration = group.children.reduce((s, c) => s + c.duration_s, 0);
        const groupFocused = focusedIdx >= flatStart && focusedIdx < flatStart + group.children.length;
        return (
          <div key={group.id} className="space-y-9" style={{ opacity: focusedIdx !== -1 && !groupFocused ? 0.6 : 1 }}>
            {allShort ? (
              // The whole group is one block of songs
              <SegmentSection
                key={flatStart}
                seg={{ ...template[0], duration_s: totalDuration }}
                flatIdx={flatStart}
                label={`${partWord(template[0].type)}, ${group.repeat_count} times`}
                {...sectionProps({ ...template[0], duration_s: totalDuration }, flatStart)}
              />
            ) : (
              // One block for each step of the group, over all of its repeats
              template.map((step, t) => (
                <SegmentSection
                  key={step.id}
                  seg={{ ...step, duration_s: step.duration_s * group.repeat_count }}
                  flatIdx={flatStart + t}
                  label={`${partWord(step.type)}, ${group.repeat_count} times`}
                  {...sectionProps({ ...step, duration_s: step.duration_s * group.repeat_count }, flatStart + t)}
                />
              ))
            )}
          </div>
        );
      })}
    </div>
  );
}

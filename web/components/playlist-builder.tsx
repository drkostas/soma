// web/components/playlist-builder.tsx
"use client";
import { useState, useRef, useEffect, useMemo, useCallback } from "react";
import { toast } from "sonner";
import PlaylistTopBar from "./playlist-top-bar";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { ChevronLeft, X } from "lucide-react";
import { Facts, Part, Scene, SongLine } from "./stadium/scene";
import { SHEET } from "./stadium/sheet";
import { Track } from "./stadium/track";
import { alternativesOrder, alternativesQuery, availableAlternatives, newSeed } from "@/lib/alternatives-order";
import { EMPTY } from "@/lib/stadium/track";
import { atHalfTempo, partWord, plannedStands, shapeWords, tempoWords } from "@/lib/stadium/run";
import RunSegmentTimeline from "./run-segment-timeline";
import SongAssignmentPanel, { SaveBar } from "./song-assignment-panel";
import SpotifyPlayer from "./spotify-player";
import PlaylistRunSelector from "./playlist-run-selector";
import PumpUpModal from "./pump-up-modal";
import { BPM_DEFAULTS, Segment, SegmentItem, RepeatGroup } from "./segment-editor";
import { flatItems } from "./run-segment-timeline";
import { SongData } from "./song-card";
import { useUndoRedo } from "@/hooks/use-undo-redo";
import { nanoid } from "nanoid";
import { parsedToItems as parsedToItemsWithIds, segsForGenerate as segsForGenerateWithIds, type ParsedStep } from "run-dj/segments";

// Parsed steps to segments and the song-pool bundling are run-dj's segments module, with nanoid ids.
const parsedToItems = (parsed: ParsedStep[]): SegmentItem[] => parsedToItemsWithIds(parsed, nanoid);
const segsForGenerate = (items: SegmentItem[]) => segsForGenerateWithIds(items, nanoid);

interface SegmentSongs { songs: SongData[]; loading?: boolean; poolCount?: number; warning?: string; }

export default function PlaylistBuilder() {
  const [items, setItems, undo, redo] = useUndoRedo<SegmentItem[]>([]);
  const [assignments, setAssignments] = useState<Record<number, SegmentSongs>>({});
  const [excludedIds, setExcludedIds] = useState<Set<string>>(new Set());
  const [focusedIdx, setFocusedIdx] = useState(-1);
  const [sources, setSources] = useState<string[]>(["liked"]);
  const [genres, setGenres] = useState<string[]>([]);
  const [genreThreshold, setGenreThreshold] = useState(0.03);
  const [previewSong, setPreviewSong] = useState<SongData | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedUrl, setSavedUrl] = useState<string | undefined>();
  const [sessionId, setSessionId] = useState<number | null>(null);
  const [workoutName, setWorkoutName] = useState<string | undefined>();
  const [hasRun, setHasRun] = useState(false);
  const [pumpUpModalOpen, setPumpUpModalOpen] = useState(false);
  const [pumpUpBankKey, setPumpUpBankKey] = useState(0);
  // Tracks the Spotify playlist ID from a loaded session — if set, Save → Update (PUT)
  const [existingPlaylistId, setExistingPlaylistId] = useState<string | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [changeRunConfirm, setChangeRunConfirm] = useState(false);
  const [skipBannerDismissed, setSkipBannerDismissed] = useState(() =>
    typeof window !== "undefined" && !!localStorage.getItem("soma_skip_banner_dismissed")
  );
  // The stand that the user touched on the track, and the songs they already sent away with "Other song".
  const [picked, setPicked] = useState<string | null>(null);
  const [finding, setFinding] = useState(false);
  const sentAwayRef = useRef<Set<string>>(new Set());
  const garminActivityIdRef = useRef<string | null>(null);
  // Refs for stale-closure-safe keyboard handlers
  const itemsRef = useRef(items);
  useEffect(() => { itemsRef.current = items; }, [items]);
  const focusedIdxRef = useRef(focusedIdx);
  useEffect(() => { focusedIdxRef.current = focusedIdx; }, [focusedIdx]);

  const abortRef = useRef<AbortController | null>(null);
  const generateDebounceRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // Per-segment abort controllers — keyed by flat index, so rapid "Widen BPM" clicks
  // cancel the previous SSE call for the same segment rather than racing.
  const segmentAbortRefs = useRef<Map<number, AbortController>>(new Map());

  // The list of runs is long on a phone, and the track of the chosen one stands at the top.
  useEffect(() => { if (hasRun) window.scrollTo(0, 0); }, [hasRun]);

  // Global keyboard shortcuts
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const tag = (e.target as HTMLElement)?.tagName;
      const inInput = tag === "INPUT" || tag === "TEXTAREA" || (e.target as HTMLElement)?.isContentEditable;
      if (inInput) return; // don't intercept text fields

      if ((e.ctrlKey || e.metaKey) && e.key === "z" && !e.shiftKey) {
        e.preventDefault();
        undo();
      } else if ((e.ctrlKey || e.metaKey) && (e.key === "y" || (e.key === "z" && e.shiftKey))) {
        e.preventDefault();
        redo();
      } else if (e.key === "Escape") {
        setFocusedIdx(-1);
        setShortcutsOpen(false);
      } else if (e.key === "?") {
        setShortcutsOpen(v => !v);
      } else if (e.key === "j" && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        const total = flatItems(itemsRef.current).length;
        if (total > 0) setFocusedIdx(prev => (prev === -1 ? 0 : Math.min(prev + 1, total - 1)));
      } else if (e.key === "k" && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        const total = flatItems(itemsRef.current).length;
        if (total > 0) setFocusedIdx(prev => (prev <= 0 ? 0 : prev - 1));
      } else if (e.key === "r" && !e.ctrlKey && !e.metaKey && focusedIdxRef.current !== -1) {
        e.preventDefault();
        void generateSegmentOnly(focusedIdxRef.current, undefined, itemsRef.current);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo, redo]); // eslint-disable-line react-hooks/exhaustive-deps

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  function handleRunSelect(run: { type: "garmin" | "plan" | "session"; data: any; segments: any[] }) {
    if (run.type === "session") {
      const garminId = run.data?.garmin_activity_id ?? null;
      const songAssignments = run.data?.song_assignments ?? {};
      const hasAssignments = Object.keys(songAssignments).length > 0;

      if (hasAssignments && garminId) {
        // Restore session: fetch timeline segments, restore stored song assignments
        fetch(`/api/playlist/garmin-runs?id=${garminId}`)
          .then(r => r.json())
          .then(data => {
            const newItems = parsedToItems(data.segments ?? []);
            if (!newItems.length) return;
            const restoredAssignments: Record<number, SegmentSongs> = {};
            for (const [k, v] of Object.entries(songAssignments as Record<string, SongData[]>)) {
              restoredAssignments[Number(k)] = { songs: v as SongData[] };
            }
            garminActivityIdRef.current = garminId;
            setItems(newItems);
            setAssignments(restoredAssignments);
            setSessionId(run.data.id);
            setWorkoutName(data.activity_name ?? "Run");
            setHasRun(true);
            // If this session was previously saved to Spotify, offer to Update instead of Create
            setExistingPlaylistId(run.data.spotify_playlist_id ?? null);
            setSavedUrl(run.data.spotify_playlist_url ?? undefined);
          })
          .catch(() => {});
        return;
      }

      // No stored assignments or no garmin ID — re-generate
      if (!garminId) {
        toast.error("This playlist cannot be opened, no run belongs to it");
        return;
      }
      fetch(`/api/playlist/garmin-runs?id=${garminId}`)
        .then(r => r.json())
        .then(data => {
          const newItems = parsedToItems(data.segments ?? []);
          if (!newItems.length) return;
          garminActivityIdRef.current = garminId;
          setItems(newItems);
          setWorkoutName(data.activity_name ?? "Run");
          setHasRun(true);
          setExistingPlaylistId(null);
          abortRef.current?.abort();
          abortRef.current = new AbortController();
          void generate(segsForGenerate(newItems), abortRef.current.signal);
        })
        .catch(() => {});
      return;
    }

    if (run.segments?.length > 0) {
      const newItems = parsedToItems(run.segments);
      garminActivityIdRef.current = run.type === "garmin" ? (run.data?.activity_id ?? null) : null;
      setItems(newItems);
      setWorkoutName(run.data?.activity_name ?? run.data?.name ?? "Run");
      setHasRun(true);
      setExistingPlaylistId(null);
      abortRef.current?.abort();
      abortRef.current = new AbortController();
      void generate(segsForGenerate(newItems), abortRef.current.signal);
    }
  }

  // Generate playlist via SSE — collapses short repeat groups via segsForGenerate
  async function generate({ segments: segs, flatIndexMap }: { segments: Segment[]; flatIndexMap: number[][] }, signal?: AbortSignal) {
    const flatCount = flatIndexMap.flat().length;
    setAssignments(Object.fromEntries(Array.from({ length: flatCount }, (_, i) => [i, { songs: [], loading: true }])));
    setSavedUrl(undefined);
    setSessionId(null);
    try {
      const res = await fetch("/api/playlist/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ segments: segs, excluded_track_ids: Array.from(excludedIds), genre_selection: genres, genre_threshold: genreThreshold, source_playlist_ids: sources, garmin_activity_id: garminActivityIdRef.current }),
        signal });
      if (!res.body) return;
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          if (!line.startsWith("data: ")) continue;
          try {
            const event = JSON.parse(line.slice(6));
            if (event.type === "segment_done") {
              // Spread songs to all flat panel indices mapped from this API segment index
              const flatIndices = flatIndexMap[event.index] ?? [event.index];
              setAssignments(prev => {
                const next = { ...prev };
                for (const fi of flatIndices) {
                  next[fi] = { songs: event.songs, loading: false, poolCount: event.pool_count, warning: undefined };
                }
                return next;
              });
            } else if (event.type === "segment_warning") {
              const flatIndices = flatIndexMap[event.index] ?? [event.index];
              setAssignments(prev => {
                const next = { ...prev };
                for (const fi of flatIndices) {
                  next[fi] = { ...next[fi], warning: event.message };
                }
                return next;
              });
            } else if (event.type === "done") {
              setSessionId(event.session_id);
            } else if (event.type === "error") {
              console.error("Playlist generation error:", event.message);
              setAssignments(prev => {
                const next = { ...prev };
                for (const k in next) {
                  if (next[k].loading) next[k] = { ...next[k], loading: false, warning: "The songs could not be chosen" };
                }
                return next;
              });
            }
          } catch (err) {
            console.error("SSE parse error:", err);
          }
        }
      }
    } catch (err: unknown) {
      if (err instanceof Error && err.name === "AbortError") return; // Ignore cancellation
      console.error("Generate failed:", err);
      setAssignments(prev => {
        const next = { ...prev };
        for (const k in next) {
          if (next[k].loading) next[k] = { ...next[k], loading: false, warning: "The songs could not be chosen" };
        }
        return next;
      });
    }
  }

  // Per-segment regeneration: runs the SSE API for a single segment only.
  // Does NOT reset other assignments — only marks the targeted flat indices as loading.
  async function generateSegmentOnly(flatIdx: number, toleranceOverride?: number, currentItems?: SegmentItem[], excludedOverride?: Set<string>) {
    const { segments: allSegs, flatIndexMap } = segsForGenerate(currentItems ?? items);
    const apiIdx = flatIndexMap.findIndex(indices => indices.includes(flatIdx));
    if (apiIdx === -1) return;

    const flatIndices = flatIndexMap[apiIdx];
    const seg = allSegs[apiIdx];
    const segWithOverride = toleranceOverride !== undefined
      ? { ...seg, bpm_tolerance: toleranceOverride }
      : seg;

    // Cancel any previous per-segment call for this flat index (rapid Widen BPM clicks)
    segmentAbortRefs.current.get(flatIdx)?.abort();
    const ac = new AbortController();
    segmentAbortRefs.current.set(flatIdx, ac);

    // Mark only the targeted flat indices as loading
    setAssignments(prev => {
      const next = { ...prev };
      for (const fi of flatIndices) {
        next[fi] = { ...next[fi], loading: true };
      }
      return next;
    });

    try {
      const res = await fetch("/api/playlist/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          segments: [segWithOverride],
          excluded_track_ids: Array.from(excludedOverride ?? excludedIds),
          genre_selection: genres,
          genre_threshold: genreThreshold,
          source_playlist_ids: sources,
          garmin_activity_id: garminActivityIdRef.current }),
        signal: ac.signal });
      if (!res.body) return;
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          if (!line.startsWith("data: ")) continue;
          try {
            const event = JSON.parse(line.slice(6));
            if (event.type === "segment_done") {
              // event.index is 0 (only one segment sent) — map to the real flat indices
              setAssignments(prev => {
                const next = { ...prev };
                for (const fi of flatIndices) {
                  next[fi] = { songs: event.songs, loading: false, poolCount: event.pool_count, warning: undefined };
                }
                return next;
              });
            } else if (event.type === "segment_warning") {
              setAssignments(prev => {
                const next = { ...prev };
                for (const fi of flatIndices) {
                  next[fi] = { ...next[fi], warning: event.message };
                }
                return next;
              });
            } else if (event.type === "error") {
              console.error("Segment regeneration error:", event.message);
              setAssignments(prev => {
                const next = { ...prev };
                for (const fi of flatIndices) {
                  if (next[fi]?.loading) next[fi] = { ...next[fi], loading: false, warning: "The songs could not be chosen" };
                }
                return next;
              });
            }
          } catch (err) {
            console.error("SSE parse error:", err);
          }
        }
      }
    } catch (err: unknown) {
      if (err instanceof Error && err.name === "AbortError") return;
      console.error("Segment regeneration failed:", err);
      setAssignments(prev => {
        const next = { ...prev };
        for (const fi of flatIndices) {
          if (next[fi]?.loading) next[fi] = { ...next[fi], loading: false, warning: "The songs could not be chosen" };
        }
        return next;
      });
    }
  }

  function handleWidenBpm(flatIdx: number) {
    // Persist the updated bpm_tolerance in items state, then regenerate only that segment.
    // Compute newTolerance once and pass as an absolute override to avoid double-adding
    // (generateSegmentOnly reads items from closure which hasn't updated yet).
    const flat = flatItems(items);
    const seg = flat[flatIdx];
    if (!seg) return;
    const newTolerance = Math.min(seg.bpm_tolerance + 15, 30);
    setItems(items.map(item => {
      if (item.type === "repeat") {
        const group = item as RepeatGroup;
        return { ...group, children: group.children.map(child =>
          (child as Segment).id === seg.id ? { ...child, bpm_tolerance: newTolerance } : child
        )};
      }
      const s = item as Segment;
      return s.id === seg.id ? { ...s, bpm_tolerance: newTolerance } : s;
    }));
    void generateSegmentOnly(flatIdx, newTolerance);
  }

  async function handleSave() {
    if (!sessionId) { toast.error("The songs are not all chosen yet, wait a moment"); return; }
    setSaving(true);
    const allTracks = [...new Set(Object.values(assignments).flatMap(a => a.songs.filter(s => !excludedIds.has(s.track_id)).map(s => s.track_id)))];
    try {
      if (existingPlaylistId) {
        // Update existing Spotify playlist (replace tracks in-place)
        const res = await fetch("/api/playlist/spotify/create", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            playlist_id: existingPlaylistId,
            session_id: sessionId,
            track_ids: allTracks,
            song_assignments: Object.fromEntries(
              Object.entries(assignments).map(([k, v]) => [k, v.songs])
            ) }) });
        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          throw new Error((errData as { error?: string }).error ?? "Update failed");
        }
        const data = await res.json();
        setSavedUrl(data.playlist_url);
      } else {
        const name = `Soma: ${workoutName ?? "Run"} · ${new Date().toLocaleDateString("en-US")}`;
        const res = await fetch("/api/playlist/spotify/create", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            session_id: sessionId,
            name,
            track_ids: allTracks,
            song_assignments: Object.fromEntries(
              Object.entries(assignments).map(([k, v]) => [k, v.songs])
            ) }) });
        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          throw new Error((errData as { error?: string }).error ?? "Save failed");
        }
        const data = await res.json();
        setSavedUrl(data.playlist_url);
        setExistingPlaylistId(data.playlist_id ?? null);
      }
    } catch (err) {
      toast.error("Failed to save to Spotify", { description: err instanceof Error ? err.message : "Check your Spotify connection in Sources" });
    } finally {
      setSaving(false);
    }
  }

  function handleExclude(segIdx: number, trackId: string) {
    const isExcluding = !excludedIds.has(trackId);
    const newExcluded = new Set(excludedIds);
    if (isExcluding) { newExcluded.add(trackId); } else { newExcluded.delete(trackId); }
    setExcludedIds(newExcluded);
    if (!isExcluding) return; // restoring — nothing more to do

    // Remove the song from ALL segment assignments locally (no SSE regeneration)
    setAssignments(prev => {
      const next: typeof prev = {};
      for (const k of Object.keys(prev)) {
        const n = Number(k);
        next[n] = { ...prev[n], songs: prev[n].songs.filter(s => s.track_id !== trackId) };
      }
      return next;
    });

    // Find the song name/artist for the toast message
    const song = Object.values(assignments).flatMap(a => a.songs).find(s => s.track_id === trackId);
    const songName = song?.name ?? "This song";
    const artistName = song?.artist_name ?? "";

    fetch("/api/playlist/blacklist", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ track_id: trackId }) })
      .then(r => r.json())
      .then((data: { count: number }) => {
        if (data.count >= 3) {
          toast(`${songName}, ${artistName}`, {
            description: "You took this song out three times",
            action: {
              label: "Never suggest",
              onClick: () => {
                void fetch("/api/playlist/blacklist/confirm", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ track_id: trackId, name: songName, artist_name: artistName }) })
                  .then(r => {
                    if (r.ok) toast.success("This song will not be suggested again");
                    else toast.error("Failed to block song");
                  })
                  .catch(() => { toast.error("Failed to block song"); });
              } },
            duration: 8000 });
        }
      })
      .catch(() => {});
  }

  async function handlePumpUp(flatIdx: number) {
    // Capture current state before the async gap to avoid stale closure issues
    const currentAssignments = assignments;
    const currentExcludedIds = excludedIds;

    const bankSongs: { track_id: string; name: string; artist_name: string; tempo: number | null; energy: number | null; duration_ms: number }[] =
      await fetch("/api/playlist/pump-up").then(r => r.json()).catch(() => []);

    if (!bankSongs.length) {
      toast("You have no pump-up songs yet", {
        description: "Press the lightning beside a song to add it",
        duration: 4000 });
      return;
    }
    // Collect all currently placed track IDs across all segments
    const allPlacedIds = new Set(
      Object.values(currentAssignments).flatMap(a => a.songs.map(s => s.track_id))
    );
    // Find first bank song not already placed and not excluded
    const song = bankSongs.find((s: { track_id: string }) => !allPlacedIds.has(s.track_id) && !currentExcludedIds.has(s.track_id));
    if (!song) {
      toast("No pump-up song is left", {
        description: "Each one is in this playlist already, or you took it out",
        duration: 4000 });
      return;
    }
    // Inject pump-up song before skip song, after other placed songs
    setAssignments(prev => {
      const existing = prev[flatIdx]?.songs ?? [];
      const nonSkip = existing.filter(s => !s.is_skip);
      const skip = existing.filter(s => s.is_skip);
      const pumpSong: SongData = {
        track_id: song.track_id,
        name: song.name,
        artist_name: song.artist_name,
        tempo: song.tempo ?? 0,
        energy: song.energy ?? 0,
        duration_ms: song.duration_ms ?? 0,
        is_skip: false };
      return { ...prev, [flatIdx]: { ...prev[flatIdx], songs: [...nonSkip, pumpSong, ...skip] } };
    });
    toast.success(`Added "${song.name}"`, { description: song.artist_name, duration: 3000 });
  }

  // Derive has_genre_warning for placed songs: true when a genre filter is active and
  // the song's genres don't intersect the selected genres (placed before filter changed).
  const assignmentsWithWarnings = useMemo(() => {
    if (genres.length === 0) return assignments;
    const result: Record<number, typeof assignments[number]> = {};
    for (const [k, v] of Object.entries(assignments)) {
      result[Number(k)] = {
        ...v,
        songs: v.songs.map(song => ({
          ...song,
          has_genre_warning: !!song.genres?.length && !song.genres.some(g => genres.includes(g)) })) };
    }
    return result;
  }, [assignments, genres]);

  function handleReplace(segIdx: number, targetTrackId: string, newSong: SongData) {
    setAssignments(prev => {
      const entry = prev[segIdx];
      if (!entry) return prev;
      return {
        ...prev,
        [segIdx]: { ...entry, songs: entry.songs.map(s => s.track_id === targetTrackId ? { ...newSong, is_skip: s.is_skip } : s) } };
    });
  }

  function resetRun() {
    abortRef.current?.abort();
    garminActivityIdRef.current = null;
    setHasRun(false);
    setItems([]);
    setAssignments({});
    setWorkoutName(undefined);
    setExistingPlaylistId(null);
    setSavedUrl(undefined);
    setPicked(null);
    setPreviewSong(null);
    sentAwayRef.current = new Set();
  }

  const planned = useMemo(() => plannedStands(items, assignments, excludedIds), [items, assignments, excludedIds]);
  // Until the user touches one, the first song is the one to look at.
  const chosen = planned.find(p => p.key === picked) ?? planned.find(p => p.song) ?? planned[0] ?? null;
  const chosenKey = chosen?.key;
  const stands = useMemo(
    () => planned.map(p => (p.key === chosenKey && (p.song || p.key === picked) ? { ...p, state: "mark" as const } : p)),
    [planned, chosenKey, picked],
  );
  const pick = useCallback((key: string) => setPicked(key), []);

  // Puts another song of the same part in the place of the chosen one. Every position of a repeated
  // part shares its songs, so all of them change together.
  async function handleOtherSong() {
    if (!chosen?.song) return;
    const { song, segment, parts, key } = chosen;
    const placed = new Set(Object.values(assignments).flatMap(a => a.songs.map(s => s.track_id)));
    setFinding(true);
    try {
      const params = alternativesQuery(
        { ...segment, min_energy: (BPM_DEFAULTS[segment.type] ?? BPM_DEFAULTS.easy).min_energy, genres },
        [...placed, ...excludedIds],
      );
      const data: unknown = await fetch(`/api/playlist/tracks?${params}`).then(r => r.json());
      const left = availableAlternatives(alternativesOrder(Array.isArray(data) ? (data as SongData[]) : [], newSeed()), placed, excludedIds);
      const next = left.find(s => !sentAwayRef.current.has(s.track_id));
      if (!next) {
        sentAwayRef.current = new Set();
        toast("No other song fits this part", { description: "Widen its tempo, or add more sources or genres", duration: 4000 });
        return;
      }
      sentAwayRef.current.add(song.track_id);
      setAssignments(prev => {
        const all = { ...prev };
        for (const fi of parts) {
          if (all[fi]) all[fi] = { ...all[fi], songs: all[fi].songs.map(s => (s.track_id === song.track_id ? { ...next, is_skip: s.is_skip, is_half_time: atHalfTempo(next.tempo, segment) } : s)) };
        }
        return all;
      });
      setPicked(key.replace(song.track_id, next.track_id));
    } catch {
      toast.error("No other song could be found just now");
    } finally {
      setFinding(false);
    }
  }

  const hasSongsPlaced = Object.values(assignments).some(a => a.songs.length > 0);

  const minutes = Math.round(flatItems(items).reduce((t, seg) => t + seg.duration_s, 0) / 60);
  const songCount = new Set(planned.flatMap(p => (p.song ? [p.song.track_id] : []))).size;
  const fastest = Math.max(0, ...planned.map(p => p.bpm ?? 0));
  const choosing = planned.some(p => p.waiting);
  const shape = choosing ? null : shapeWords(planned);

  return (
    <>
      <Scene
        title="Plan a run"
        above={
          hasRun && (
            <button type="button" className="st-tab -ml-1 flex items-center gap-1" onClick={() => { if (hasSongsPlaced) { setChangeRunConfirm(true); } else { resetRun(); } }}>
              <ChevronLeft className="h-5 w-5" /> Other run
            </button>
          )
        }
        under={hasRun ? <>{workoutName}{shape && <span className="block">{shape}</span>}</> : "Choose a run, and every part of it gets songs at its tempo"}
        picture={
          <Track
            stands={hasRun ? stands : EMPTY}
            middle={hasRun ? { big: String(minutes), small: "minutes to run" } : undefined}
            label={hasRun ? "The songs of your run" : "An empty track"}
            onPick={hasRun && planned.length ? pick : undefined}
          />
        }
      />
      {hasRun && (
        <div className="st-floor st-first st-edge">
          {chosen && (
            <SongLine
              name={chosen.song ? chosen.song.name : choosing ? "Choosing songs…" : `${partWord(chosen.segment.type)}, no song yet`}
              under={chosen.song ? [tempoWords(chosen.song.tempo, chosen.bpm), chosen.song.artist_name].filter(Boolean).join(". ") : `${chosen.segment.bpm_min} to ${chosen.segment.bpm_max} beats a minute`}
            >
              {chosen.song && (
                <button type="button" className="st-btn" onClick={() => void handleOtherSong()} disabled={finding}>
                  Other song
                </button>
              )}
            </SongLine>
          )}
          <Facts
            facts={[
              ["Length", `${minutes} min`],
              ["Songs", songCount],
              ["Fastest", fastest || "–"],
            ]}
          />
        </div>
      )}
      <div className="st-rest">
        <div className="st-edge pb-8 pt-7">
          <PlaylistTopBar sources={sources} onSourcesChange={setSources} genres={genres} onGenresChange={setGenres} genreThreshold={genreThreshold} onThresholdChange={setGenreThreshold} onOpenBank={() => setPumpUpModalOpen(true)} onOpenShortcuts={() => setShortcutsOpen(true)} />

          {!hasRun ? (
            <PlaylistRunSelector onSelect={handleRunSelect} />
          ) : (
            <div className="st-columns">
              <RunSegmentTimeline
                items={items}
                onSavePlan={async (name) => {
                  // Store template-only hierarchical format (strip IDs)
                  function serializeItems(its: SegmentItem[]) {
                    return its.map(it => {
                      if (it.type === "repeat") {
                        const { id: _id, children, ...rest } = it;
                        return { ...rest, children: children.slice(0, it.template_size).map(({ id: _cid, ...cr }) => cr) };
                      }
                      const { id: _id, ...rest } = it as Segment;
                      return rest;
                    });
                  }
                  const flat = flatItems(items);
                  const res = await fetch("/api/playlist/workout-plans", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      name,
                      segments: serializeItems(items),
                      sport_type: "running",
                      total_duration_s: flat.reduce((s, seg) => s + seg.duration_s, 0),
                      source: "builder",
                      garmin_activity_id: garminActivityIdRef.current }) });
                  if (!res.ok) throw new Error("Server error saving plan");
                }}
                onChange={(newItems) => {
                  const oldFlat = flatItems(items);
                  const newFlat = flatItems(newItems);
                  setItems(newItems);
                  if (newFlat.length === 0) return;

                  // Detect structural change: segments added, removed, or reordered
                  // (reorder changes flat-index→assignment mapping so full regen is needed)
                  const oldIds = oldFlat.map(s => s.id).join(",");
                  const newIds = newFlat.map(s => s.id).join(",");
                  const isStructural = oldIds !== newIds;

                  clearTimeout(generateDebounceRef.current);
                  if (isStructural) {
                    // Structural change: full regenerate
                    generateDebounceRef.current = setTimeout(() => {
                      abortRef.current?.abort();
                      abortRef.current = new AbortController();
                      void generate(segsForGenerate(newItems), abortRef.current.signal);
                    }, 600);
                  } else {
                    // Same segments, same order: find which changed (type/duration/bpm/valence)
                    const oldById = new Map(oldFlat.map(s => [s.id, s]));
                    const changedFlatIndices = newFlat.reduce<number[]>((acc, seg, fi) => {
                      const old = oldById.get(seg.id);
                      if (!old) return acc;
                      const changed = seg.type !== old.type || seg.duration_s !== old.duration_s
                        || seg.bpm_min !== old.bpm_min || seg.bpm_max !== old.bpm_max
                        || seg.bpm_tolerance !== old.bpm_tolerance
                        || seg.valence_min !== old.valence_min || seg.valence_max !== old.valence_max;
                      if (changed) acc.push(fi);
                      return acc;
                    }, []);

                    if (changedFlatIndices.length === 0) return; // no-op (e.g. only sync_mode changed)

                    // Per-segment regenerate: only affected indices, preserving all others
                    generateDebounceRef.current = setTimeout(() => {
                      for (const fi of changedFlatIndices) {
                        void generateSegmentOnly(fi, undefined, newItems);
                      }
                    }, 600);
                  }
                }}
                focusedIdx={focusedIdx}
                onFocus={(i) => setFocusedIdx(i === focusedIdx ? -1 : i)}
                onPumpUp={handlePumpUp}
              />
              <Part title="Songs" side={<span className="st-small st-soft">Touch a song to hear it</span>}>
                {/* Shown until the user closes it once */}
                {sessionId !== null && !skipBannerDismissed && (
                  <div className="mb-5 flex items-start gap-3 border-y py-3">
                    <p className="st-small flex-1">
                      <strong className="font-semibold">The last song of a part is there to be skipped.</strong> Start it about a minute before the part ends, and skip it when your watch vibrates. The music of the next part begins at once.
                    </p>
                    <button
                      type="button"
                      className="st-icon -mt-1.5"
                      onClick={() => { localStorage.setItem("soma_skip_banner_dismissed", "1"); setSkipBannerDismissed(true); }}
                      aria-label="Close this note"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                )}
                <SongAssignmentPanel
                  items={items}
                  assignments={assignmentsWithWarnings}
                  excludedIds={excludedIds}
                  selectedGenres={genres}
                  focusedIdx={focusedIdx}
                  onFocus={(i) => setFocusedIdx(i === focusedIdx ? -1 : i)}
                  onExclude={handleExclude}
                  onReplace={handleReplace}
                  onPlace={(idx, song) => setAssignments(prev => {
                    const existing = prev[idx]?.songs ?? [];
                    if (existing.some(s => s.track_id === song.track_id)) return prev;
                    return { ...prev, [idx]: { ...prev[idx], songs: [...existing.filter(s => !s.is_skip), song, ...existing.filter(s => s.is_skip)] } };
                  })}
                  onReorder={(idx, songs) => setAssignments(prev => ({ ...prev, [idx]: { ...prev[idx], songs } }))}
                  onPreview={setPreviewSong}
                  playingId={previewSong?.track_id}
                  onPumpUp={handlePumpUp}
                  onWidenBpm={handleWidenBpm}
                  onAddPlaylists={() => {
                    toast("Open Sources to add more playlists", { duration: 4000 });
                  }}
                  onBankChanged={() => setPumpUpBankKey(k => k + 1)}
                />
              </Part>
            </div>
          )}
        </div>
        {hasRun && (
          <div className="st-dock">
            <SpotifyPlayer currentSong={previewSong} onClose={() => setPreviewSong(null)} />
            <SaveBar assignments={assignments} excludedIds={excludedIds} onSave={handleSave} saving={saving} savedUrl={savedUrl} />
          </div>
        )}
      </div>

      {/* The pump-up songs */}
      <PumpUpModal open={pumpUpModalOpen} onClose={() => setPumpUpModalOpen(false)} refreshKey={pumpUpBankKey} />
      {/* Asks before the songs of this plan are lost */}
      <Dialog open={changeRunConfirm} onOpenChange={setChangeRunConfirm}>
        <DialogContent className={`${SHEET} max-w-[min(24rem,calc(100vw-24px))]`}>
          <DialogHeader>
            <DialogTitle className="st-h2">Choose another run?</DialogTitle>
            <DialogDescription>The songs of this plan are lost when you go back to the list.</DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2.5">
            <button type="button" className="st-quiet" onClick={() => setChangeRunConfirm(false)}>Stay here</button>
            <button type="button" className="st-btn" onClick={() => { setChangeRunConfirm(false); resetRun(); }}>Other run</button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {/* The keys */}
      <Dialog open={shortcutsOpen} onOpenChange={setShortcutsOpen}>
        <DialogContent className={`${SHEET} max-w-[min(24rem,calc(100vw-24px))]`}>
          <DialogHeader>
            <DialogTitle className="st-h2">Keys</DialogTitle>
            <DialogDescription>They work while no field is open.</DialogDescription>
          </DialogHeader>
          <dl className="st-rows">
            {([
              ["Ctrl + Z", "Undo"],
              ["Ctrl + Y", "Do it again"],
              ["J and K", "Next and previous part"],
              ["R", "New songs for the open part"],
              ["Escape", "Close the part"],
              ["?", "Show or hide the keys"],
            ] as [string, string][]).map(([key, label]) => (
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

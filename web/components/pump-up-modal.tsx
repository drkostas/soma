// web/components/pump-up-modal.tsx
"use client";
import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "sonner";
import { X } from "lucide-react";
import { SHEET } from "./stadium/sheet";
import { Rows } from "./stadium/track";

interface PumpUpSong {
  track_id: string;
  name: string;
  artist_name: string;
  tempo: number | null;
  energy: number | null;
  added_at: string;
}

interface Props {
  open: boolean;
  onClose: () => void;
  refreshKey?: number;
}

export default function PumpUpModal({ open, onClose, refreshKey }: Props) {
  const [songs, setSongs] = useState<PumpUpSong[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch for the newly opened selection; the remaining setState calls run after the response.
    setLoading(true);
    fetch("/api/playlist/pump-up")
      .then(r => r.json())
      .then((data: PumpUpSong[]) => setSongs(data))
      .catch(() => setSongs([]))
      .finally(() => setLoading(false));
  }, [open, refreshKey]);

  function handleRemove(trackId: string) {
    const snapshot = songs;
    setSongs(prev => prev.filter(s => s.track_id !== trackId)); // optimistic
    fetch(`/api/playlist/pump-up/${trackId}`, { method: "DELETE" })
      .then(r => {
        if (!r.ok) { setSongs(snapshot); toast.error("The song was not taken out"); }
      })
      .catch(() => { setSongs(snapshot); toast.error("The song was not taken out"); });
  }

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent className={`${SHEET} max-h-[85dvh] max-w-[min(28rem,calc(100vw-24px))] overflow-y-auto`}>
        <DialogHeader>
          <DialogTitle className="st-h2">Pump-up songs</DialogTitle>
          <DialogDescription>{songs.length} of 10. One of them goes into a part when you press its lightning.</DialogDescription>
        </DialogHeader>
        {loading ? (
          <p className="st-soft py-2">Loading…</p>
        ) : songs.length === 0 ? (
          <p className="py-2">None yet. Press the lightning beside a song in your plan to add it.</p>
        ) : (
          <div className="st-rows">
            {songs.map(song => (
              <div key={song.track_id} className="flex items-center gap-3 py-2">
                <Rows bpm={song.tempo} />
                <div className="min-w-0 flex-1">
                  <div className="st-row-name break-words">{song.name}</div>
                  <div className="st-small st-soft break-words">{song.artist_name}</div>
                </div>
                <div className="st-small shrink-0 text-right">
                  {song.tempo != null && <div>{song.tempo.toFixed(0)} bpm</div>}
                  <div className="st-soft">energy {Math.round((song.energy ?? 0) * 100)}</div>
                </div>
                <button type="button" className="st-icon" onClick={() => handleRemove(song.track_id)} aria-label={`Take out ${song.name}`} title="Take it out">
                  <X className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

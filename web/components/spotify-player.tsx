// web/components/spotify-player.tsx
"use client";
import { X } from "lucide-react";
import { SongData } from "./song-card";

interface Props {
  currentSong: SongData | null;
  onClose: () => void;
}

// Uses Spotify's official embed widget — no SDK, no Premium required.
// Free users get a 30s preview; Premium users get the full song.
// All playback happens inside the iframe; no server calls needed.
export default function SpotifyPlayer({ currentSong, onClose }: Props) {
  if (!currentSong) return null;
  return (
    <div className="st-edge flex items-center gap-1 pt-3">
      <iframe
        key={currentSong.track_id}
        title={`${currentSong.name} on Spotify`}
        src={`https://open.spotify.com/embed/track/${currentSong.track_id}?utm_source=generator&theme=0&autoplay=1`}
        width="100%"
        height="80"
        frameBorder="0"
        allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"
        loading="eager"
        className="block min-w-0 flex-1"
      />
      <button type="button" className="st-icon" onClick={onClose} aria-label="Close the player">
        <X className="h-5 w-5" />
      </button>
    </div>
  );
}

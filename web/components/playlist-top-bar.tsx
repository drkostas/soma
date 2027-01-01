// web/components/playlist-top-bar.tsx
"use client";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ChevronDown, Keyboard } from "lucide-react";
import PlaylistSourcePicker from "./playlist-source-picker";
import PlaylistGenrePicker from "./playlist-genre-picker";
import { SHEET } from "./stadium/sheet";

interface ChoiceProps {
  sources: string[];
  onSourcesChange: (v: string[]) => void;
  genres: string[];
  onGenresChange: (v: string[]) => void;
  genreThreshold: number;
  onThresholdChange: (v: number) => void;
  disabled?: boolean;
}

/** From which playlists and genres songs are chosen. The page that plans and the one that plays both have it. */
export function SourceChoice({ sources, onSourcesChange, genres, onGenresChange, genreThreshold, onThresholdChange, disabled }: ChoiceProps) {
  return (
    <>
      <Popover>
        <PopoverTrigger className="st-quiet st-low" disabled={disabled}>
          Sources {sources.length} <ChevronDown className="h-4 w-4" />
        </PopoverTrigger>
        <PopoverContent align="start" collisionPadding={12} className={`${SHEET} w-80 max-w-[calc(100vw-24px)]`}>
          <PlaylistSourcePicker selected={sources} onChange={onSourcesChange} />
        </PopoverContent>
      </Popover>
      <Popover>
        <PopoverTrigger className="st-quiet st-low" disabled={disabled}>
          Genres {genres.length || "any"} <ChevronDown className="h-4 w-4" />
        </PopoverTrigger>
        <PopoverContent align="start" collisionPadding={12} className={`${SHEET} w-80 max-w-[calc(100vw-24px)]`}>
          <PlaylistGenrePicker selected={genres} onChange={onGenresChange} threshold={genreThreshold} onThresholdChange={onThresholdChange} />
        </PopoverContent>
      </Popover>
    </>
  );
}

interface Props extends ChoiceProps {
  onOpenBank: () => void;
  onOpenShortcuts: () => void;
}

export default function PlaylistTopBar({ onOpenBank, onOpenShortcuts, ...choice }: Props) {
  return (
    <div className="[.st-facts+&]:mt-7 flex flex-wrap items-center gap-2.5">
      <SourceChoice {...choice} />
      <button type="button" className="st-quiet st-low" onClick={onOpenBank}>
        Pump-up songs
      </button>
      <button type="button" className="st-icon st-keys" onClick={onOpenShortcuts} title="Keys (?)" aria-label="Keys">
        <Keyboard className="h-5 w-5" />
      </button>
    </div>
  );
}

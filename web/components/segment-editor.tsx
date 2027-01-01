// web/components/segment-editor.tsx
"use client";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { SHEET } from "./stadium/sheet";
import { partWord } from "@/lib/stadium/run";
import { SEGMENT_TYPES, BPM_DEFAULTS, type SegmentType, type Segment } from "run-dj/segments";

// The segment model (types, BPM and valence ranges) is run-dj's segments module, shared with the app.
export { SEGMENT_TYPES, BPM_DEFAULTS, type SegmentType, type Segment, type RepeatGroup, type SegmentItem } from "run-dj/segments";

interface Props {
  segment: Segment;
  onChange: (s: Segment) => void;
}

export default function SegmentEditor({ segment, onChange }: Props) {
  const mins = Math.floor(segment.duration_s / 60);
  const secs = segment.duration_s % 60;

  function update(patch: Partial<Segment>) {
    onChange({ ...segment, ...patch });
  }

  const number = (label: string, value: number, onValue: (n: number) => void, more?: { min?: number; max?: number }) => (
    <input type="number" aria-label={label} value={Number.isNaN(value) ? "" : value} {...more} className="st-field w-[4.75rem]" onChange={e => onValue(parseInt(e.target.value || "0"))} />
  );

  return (
    <div className="space-y-5 pb-5 pt-1">
      <div className="flex flex-wrap gap-x-8 gap-y-5">
        <div>
          <div className="st-small mb-1.5">Kind</div>
          <Select value={segment.type} onValueChange={(v) => { const t = v as SegmentType; const bpm = BPM_DEFAULTS[t]; update({ type: t, bpm_min: bpm.min, bpm_max: bpm.max, valence_min: bpm.valence_min, valence_max: bpm.valence_max }); }}>
            <SelectTrigger className="st-field !h-11 w-40 text-[1rem]" aria-label="Kind"><SelectValue /></SelectTrigger>
            <SelectContent className={SHEET}>
              {SEGMENT_TYPES.map(t => <SelectItem key={t} value={t} className="min-h-10 text-[1rem]">{partWord(t)}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div>
          <div className="st-small mb-1.5">Length</div>
          <div className="flex items-center gap-2">
            {number("Minutes", mins, n => update({ duration_s: n * 60 + secs }), { min: 0 })}
            <span className="st-small">min</span>
            {number("Seconds", secs, n => update({ duration_s: mins * 60 + n }), { min: 0, max: 59 })}
            <span className="st-small">sec</span>
          </div>
        </div>
      </div>

      <div>
        <div className="st-small mb-1.5">Beats a minute, and how far a song may be from them</div>
        <div className="flex flex-wrap items-center gap-2">
          {number("Slowest", segment.bpm_min, n => update({ bpm_min: n }))}
          <span className="st-small">to</span>
          {number("Fastest", segment.bpm_max, n => update({ bpm_max: n }))}
          <span className="st-small">±</span>
          {number("How far away", segment.bpm_tolerance, n => update({ bpm_tolerance: n }))}
        </div>
      </div>

      <div>
        <div className="st-small mb-3 flex justify-between gap-4">
          <span>Mood, from sad (0) to happy (1)</span>
          <span>{segment.valence_min.toFixed(1)} to {segment.valence_max.toFixed(1)}</span>
        </div>
        <Slider
          min={0} max={1} step={0.1}
          value={[segment.valence_min, segment.valence_max]}
          onValueChange={([min, max]) => update({ valence_min: min, valence_max: max })}
          aria-label="Mood"
        />
      </div>

      <div>
        <div className="st-small mb-1.5">Steps on the beat</div>
        <div className="st-choice">
          {([["auto", "Auto"], ["sync", "In step"], ["async", "Free"]] as const).map(([m, word]) => (
            <button key={m} type="button" aria-pressed={segment.sync_mode === m} onClick={() => update({ sync_mode: m })}>
              {word}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

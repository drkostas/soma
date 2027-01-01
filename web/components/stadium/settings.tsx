"use client";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { choosePair, PAIRS, usePair, type Pair } from "@/lib/stadium/pair";
import { SHEET } from "./sheet";

const SWATCHES: Record<Pair, [string, string]> = { violet: ["#a084ff", "#d8ff3e"], red: ["#ff5a3c", "#ffe24a"] };

/** The settings of the music pages. */
export function StadiumSettings() {
  const pair = usePair();
  return (
    <Popover>
      <PopoverTrigger className="st-icon ml-auto" style={{ color: "var(--ink)" }} aria-label="Settings of these pages">
        <svg width="26" height="14" viewBox="0 0 26 14" aria-hidden="true">
          <path d="M1 3h24M1 11h24" stroke="currentColor" strokeWidth="2" />
        </svg>
      </PopoverTrigger>
      <PopoverContent align="end" collisionPadding={12} className={`${SHEET} w-72 p-5`}>
        <h2 className="st-h2 mb-3">Colours</h2>
        <div className="st-rows" role="radiogroup" aria-label="Colours">
          {PAIRS.map((p) => (
            <button key={p.id} type="button" role="radio" aria-checked={pair === p.id} className="st-row" onClick={() => choosePair(p.id)}>
              <span className="flex items-center gap-3">
                <svg width="44" height="24" viewBox="0 0 44 24" aria-hidden="true">
                  {[0, 1, 2, 3].map((i) => (
                    <g key={i}>
                      <rect x="0" y={18 - i * 6} width="21" height="4.5" fill={SWATCHES[p.id][0]} />
                      <rect x="23" y={18 - i * 6} width="21" height="4.5" fill={SWATCHES[p.id][1]} />
                    </g>
                  ))}
                </svg>
                <span className="st-row-name flex-1">{p.name}</span>
                {pair === p.id && <span className="st-small">Chosen</span>}
              </span>
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

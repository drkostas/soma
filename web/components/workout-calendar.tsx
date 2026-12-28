"use client";

import { useState, useRef, useEffect, useMemo } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { WorkoutDetailModal } from "./workout-detail-modal";
import { calendarWeeks, monthName } from "@/lib/calendar-days";

interface CalendarDay {
  day: string | Date; // YYYY-MM-DD or Date from pg
  // Hevy can return a workout with no title, and the colour map below already guards on it.
  program: string | null;
  hevy_id: string;
}

interface Props {
  data: CalendarDay[];
  /** The day of the person who asked for the page (`todayForRequest`), see `calendarWeeks`. */
  today: string;
}

const PROGRAM_PALETTE = [
  "#3b82f6", // blue
  "#22c55e", // green
  "#f97316", // orange
  "#a855f7", // purple
  "#06b6d4", // cyan
  "#f43f5e", // rose
  "#eab308", // yellow
  "#10b981", // emerald
];

// Deterministic hash: maps a string to a palette index
function hashStringToIndex(str: string, len: number): number {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash * 31 + str.charCodeAt(i)) % len;
  }
  return hash;
}

export function WorkoutCalendar({ data, today }: Props) {
  const [weeksBack, setWeeksBack] = useState(0); // 0 = current 26 weeks
  const [selectedWorkoutId, setSelectedWorkoutId] = useState<string | null>(null);
  const [_tooltip, setTooltip] = useState<{
    x: number;
    y: number;
    date: string;
    program: string;
  } | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const WEEKS_SHOWN = 26;

  // The color comes from the name, so a program always has the same one. When two names lead to one color,
  // the later in the alphabet gets a color that no other program has, so that the legend can tell them apart.
  const programColors = useMemo(() => {
    const colors: Record<string, string> = {};
    const own = (program: string) => PROGRAM_PALETTE[hashStringToIndex(program, PROGRAM_PALETTE.length)];
    const programs = [...new Set(data.flatMap((c) => (c.program ? [c.program] : [])))].sort();
    const isFree = (color: string) => !Object.values(colors).includes(color);
    for (const program of programs) if (isFree(own(program))) colors[program] = own(program);
    for (const program of programs) colors[program] ??= PROGRAM_PALETTE.find(isFree) ?? own(program);
    return colors;
  }, [data]);

  // Build day lookup: date → CalendarDay[]
  const dayMap = useMemo(() => {
    const map = new Map<string, CalendarDay[]>();
    for (const c of data) {
      const d = c.day instanceof Date
        ? (c.day as Date).toISOString().split("T")[0]
        : String(c.day).slice(0, 10);
      const existing = map.get(d) || [];
      existing.push({ ...c, day: d });
      map.set(d, existing);
    }
    return map;
  }, [data]);

  const weeks = useMemo(
    () =>
      calendarWeeks(today, WEEKS_SHOWN, weeksBack).map((days) =>
        days.map((date) => ({ date, workouts: dayMap.get(date) || [] }))
      ),
    [today, weeksBack, dayMap]
  );

  // Month labels, with the year when it is not this one
  const monthLabels = useMemo(() => {
    const labels: { label: string; colStart: number }[] = [];
    weeks.forEach((week, colStart) => {
      const day = week[0].date;
      const label = day.slice(0, 4) === today.slice(0, 4) ? monthName(day) : `${monthName(day)} '${day.slice(2, 4)}`;
      if (label !== labels.at(-1)?.label) labels.push({ label, colStart });
    });
    return labels;
  }, [weeks, today]);

  // Stats for the view
  const viewStats = useMemo(() => {
    let activeDays = 0;
    for (const week of weeks) {
      if (!week) continue;
      for (const cell of week) {
        if (cell && cell.workouts.length > 0) activeDays++;
      }
    }
    return { activeDays };
  }, [weeks]);

  const dayLabels = ["Mon", "", "Wed", "", "Fri", "", "Sun"];

  // Can navigate?
  const hasOlderData = useMemo(
    () => [...dayMap.keys()].some((day) => day < weeks[0][0].date),
    [dayMap, weeks]
  );

  const canGoNewer = weeksBack > 0;

  const handleDayClick = (workouts: CalendarDay[]) => {
    if (workouts.length === 0) return;
    // Open the first workout (most common case: 1 workout per day)
    setSelectedWorkoutId(workouts[0].hevy_id);
  };

  // Close tooltip on scroll/resize
  useEffect(() => {
    const close = () => setTooltip(null);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, []);

  return (
    <div ref={containerRef} className="relative">
      {/* Navigation header */}
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2">
          <button
            onClick={() => setWeeksBack(w => w + WEEKS_SHOWN)}
            disabled={!hasOlderData}
            className="p-2 rounded-md hover:bg-accent/50 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
            title="Earlier"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            onClick={() => setWeeksBack(w => Math.max(0, w - WEEKS_SHOWN))}
            disabled={!canGoNewer}
            className="p-2 rounded-md hover:bg-accent/50 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
            title="Later"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
          {weeksBack > 0 && (
            <button
              onClick={() => setWeeksBack(0)}
              className="text-[10px] text-muted-foreground hover:text-foreground transition-colors px-2.5 py-1.5 rounded border border-border/50"
            >
              Today
            </button>
          )}
        </div>
        <span className="text-xs text-muted-foreground">
          {viewStats.activeDays} sessions in {WEEKS_SHOWN} weeks
        </span>
      </div>

      {/* Month labels row */}
      <div className="flex ml-7 mb-1">
        {monthLabels.map((ml, i) => {
          const nextCol = i < monthLabels.length - 1 ? monthLabels[i + 1].colStart : weeks.length;
          const span = nextCol - ml.colStart;
          return (
            <div
              key={`${ml.label}-${ml.colStart}`}
              className="text-[10px] text-muted-foreground"
              style={{ flex: span }}
            >
              {ml.label}
            </div>
          );
        })}
      </div>

      {/* Grid */}
      <div className="flex gap-[2px]">
        {/* Day labels */}
        <div className="flex flex-col gap-[2px] mr-0.5 shrink-0">
          {dayLabels.map((label, i) => (
            <div
              key={i}
              className="flex flex-1 min-h-0 items-center justify-end"
            >
              <span className="text-[10px] text-muted-foreground w-5 text-right leading-none">
                {label}
              </span>
            </div>
          ))}
        </div>

        {/* Week columns */}
        {weeks.map((week, wi) => (
          <div key={wi} className="flex flex-col gap-[2px] flex-1 min-w-0">
            {Array.from({ length: 7 }, (_, di) => {
              const cell = week?.[di];
              if (!cell) {
                return <div key={di} className="w-full" style={{ aspectRatio: "1" }} />;
              }
              const count = cell.workouts.length;
              const isActive = count > 0;
              const isToday = cell.date === today;
              const program = cell.workouts[0]?.program;
              const color = program ? programColors[program] : undefined;
              const opacity = count >= 3 ? 1.0 : count >= 2 ? 0.75 : count >= 1 ? 0.5 : 0;

              return (
                <div
                  key={di}
                  className={`w-full rounded-[2px] transition-all ${
                    !isActive ? "bg-muted/20" : ""
                  } ${
                    isActive
                      ? "cursor-pointer hover:ring-1 hover:ring-foreground/30 hover:brightness-110 active:brightness-125 active:ring-1 active:ring-foreground/40"
                      : "hover:bg-muted/40"
                  } ${
                    isToday ? "ring-2 ring-primary" : ""
                  }`}
                  style={{
                    aspectRatio: "1",
                    ...(isActive && color
                      ? { backgroundColor: color, opacity }
                      : isActive
                        ? { backgroundColor: "var(--primary)", opacity }
                        : {}) }}
                  title={`${cell.date}${program ? ` — ${program}` : ""}${count > 1 ? ` (${count} workouts)` : ""}`}
                  onClick={() => handleDayClick(cell.workouts)}
                />
              );
            })}
          </div>
        ))}
      </div>

      {/* Legend */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-2 text-[10px] text-muted-foreground">
        {Object.entries(programColors).map(([program, color]) => (
          <span key={program} className="flex items-center gap-1">
            <span
              className="w-[10px] h-[10px] rounded-[2px]"
              style={{ backgroundColor: color, opacity: 0.75 }}
            />
            {program}
          </span>
        ))}
        <span className="flex items-center gap-1">
          <span className="w-[10px] h-[10px] rounded-[2px] bg-muted/40" />
          Rest
        </span>
      </div>

      {/* Workout detail modal */}
      <WorkoutDetailModal
        workoutId={selectedWorkoutId}
        onClose={() => setSelectedWorkoutId(null)}
      />
    </div>
  );
}

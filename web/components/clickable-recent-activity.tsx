"use client";

import { durationStr } from "banister";
import { useState, useSyncExternalStore } from "react";
import { ActivityDetailModal } from "./activity-detail-modal";
import { WorkoutDetailModal } from "./workout-detail-modal";
import {
  Footprints,
  Dumbbell,
  Wind,
  Snowflake,
  Mountain,
  Activity,
  Bike,
  Waves,
  PersonStanding,
  Heart,
} from "lucide-react";

const ACTIVITY_ICONS: Record<string, React.ReactNode> = {
  running: <Footprints className="h-3.5 w-3.5 text-green-400" />,
  strength_training: <Dumbbell className="h-3.5 w-3.5 text-orange-400" />,
  kiteboarding_v2: <Wind className="h-3.5 w-3.5 text-cyan-400" />,
  wind_kite_surfing: <Wind className="h-3.5 w-3.5 text-cyan-400" />,
  resort_snowboarding: <Snowflake className="h-3.5 w-3.5 text-blue-300" />,
  resort_skiing_snowboarding_ws: <Snowflake className="h-3.5 w-3.5 text-blue-300" />,
  hiking: <Mountain className="h-3.5 w-3.5 text-green-400" />,
  walking: <PersonStanding className="h-3.5 w-3.5 text-emerald-400" />,
  cycling: <Bike className="h-3.5 w-3.5 text-yellow-400" />,
  e_bike_fitness: <Bike className="h-3.5 w-3.5 text-yellow-400" />,
  lap_swimming: <Waves className="h-3.5 w-3.5 text-blue-400" />,
  indoor_cardio: <Heart className="h-3.5 w-3.5 text-red-400" />,
  treadmill_running: <Footprints className="h-3.5 w-3.5 text-green-400" />,
};

interface RecentActivity {
  type_key: string;
  date: string;
  name: string;
  distance_km: number;
  duration_min: number;
  calories: number | null;
  // One of these will be set depending on source
  activity_id?: string | null;
  workout_id?: string;
}


function absoluteDate(dateStr: string) {
  return new Date(dateStr).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

// relativeDate() reads the current time, so the label a cached server render
// produces can differ from what the browser computes on hydration (React #418).
// Show the absolute date on the server and the first client render, then switch
// to the relative label after mount so both passes emit the same text.
function relativeDate(dateStr: string) {
  // Calendar days, not spans of 24 hours: a session of the evening before is "Yesterday" the next
  // morning, and one of a later hour on the same day is "Today" and never "-1d ago".
  const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((midnight(new Date()) - midnight(new Date(dateStr))) / 86_400_000);
  if (diffDays <= 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  if (diffDays < 7) return `${diffDays}d ago`;
  return absoluteDate(dateStr);
}

const ACTIVITY_LABELS: Record<string, string> = {
  running: "Run",
  strength_training: "Gym",
  kiteboarding_v2: "Kite",
  wind_kite_surfing: "Kite",
  resort_snowboarding: "Snow",
  resort_skiing_snowboarding_ws: "Snow",
  hiking: "Hike",
  walking: "Walk",
  cycling: "Cycle",
  e_bike_fitness: "E-Bike",
  lap_swimming: "Swim",
  indoor_cardio: "Cardio",
  treadmill_running: "Treadmill",
};

// Stable no-op store that reports false on the server and the first client
// render, then true, so the time-relative labels can be deferred past hydration
// without a setState-in-effect.
const emptySubscribe = () => () => {};

export function ClickableRecentActivity({ activities }: { activities: RecentActivity[] }) {
  const [selectedActivityId, setSelectedActivityId] = useState<string | null>(null);
  const [selectedWorkoutId, setSelectedWorkoutId] = useState<string | null>(null);
  // Relative labels depend on the current time, so defer them past hydration
  // to keep the server and first client render identical (see relativeDate above).
  const mounted = useSyncExternalStore(emptySubscribe, () => true, () => false);

  return (
    <>
      <div className="space-y-3">
        {activities.map((a, i) => {
          const icon = ACTIVITY_ICONS[a.type_key] || <Activity className="h-3.5 w-3.5 text-muted-foreground" />;
          const isGym = a.type_key === "strength_training";
          return (
            <div
              key={i}
              className="flex items-center gap-3 text-sm cursor-pointer hover:bg-accent/20 active:bg-accent/30 -mx-2 px-2 py-1 rounded transition-colors focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background"
              onClick={() => {
                if (isGym && a.workout_id) {
                  setSelectedWorkoutId(a.workout_id);
                } else if (a.activity_id) {
                  setSelectedActivityId(a.activity_id);
                }
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  if (isGym && a.workout_id) {
                    setSelectedWorkoutId(a.workout_id);
                  } else if (a.activity_id) {
                    setSelectedActivityId(a.activity_id);
                  }
                }
              }}
              tabIndex={0}
              role="button"
            >
              <div className="flex items-center justify-center w-8 h-8 rounded-full bg-muted shrink-0">
                {icon}
              </div>
              <div className="flex-1 min-w-0">
                <div className="font-medium truncate">{a.name}</div>
                <div className="text-xs text-muted-foreground flex items-center gap-1.5">
                  <span>{mounted ? relativeDate(a.date) : absoluteDate(a.date)}</span>
                  <span className="text-muted-foreground/40">·</span>
                  <span>{ACTIVITY_LABELS[a.type_key] || a.type_key}</span>
                </div>
              </div>
              <div className="text-right text-xs shrink-0">
                <div className="text-muted-foreground">
                  {a.distance_km > 0 ? `${a.distance_km.toFixed(1)} km` : durationStr(a.duration_min * 60)}
                </div>
                <div className="text-muted-foreground/60">
                  {a.distance_km > 0 ? durationStr(a.duration_min * 60) : a.calories ? `${Math.round(a.calories)} cal` : ""}
                </div>
              </div>
            </div>
          );
        })}
      </div>
      <ActivityDetailModal activityId={selectedActivityId} onClose={() => setSelectedActivityId(null)} />
      <WorkoutDetailModal workoutId={selectedWorkoutId} onClose={() => setSelectedWorkoutId(null)} />
    </>
  );
}

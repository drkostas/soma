import { useEffect, useRef, useState } from "react";
import { ScrollView, View, RefreshControl, TextInput, Pressable } from "react-native";
import { Text, Card, Badge, SegmentedControl, ProgressBar, Button, Modal, Pill, PillGroup, Sparkline } from "soma-style";
import { useLocalSearchParams, useRouter } from "expo-router";
import {
  useSomaPlan, usePresets, logPresetMeal, deleteMeal, quickAddMeal, skipSlot, useDrinks, logDrink, deleteDrink, closeDay,
  reopenDay, copyDay, restoreLog, rebalanceMeals, presetItems, presetBaseMacros, useOnboard, useRecentMeals,
  fetchJson, usePullRefresh, todayLocal, type Preset, type SomaMeal,
} from "../../lib/api";
import { MealCaptureInput } from "../../components/MealCaptureInput";
import { MealCaptureStatus } from "../../components/MealCaptureStatus";
import { slotForHour } from "../../lib/meal-capture";
import { runKcal, runIsPlanned, runPredictionNote } from "../../lib/burn-row";
import { NutritionOnboarding } from "../../components/nutrition-onboarding";
import { NutritionTour, type TourTarget } from "../../components/nutrition-tour";
import { syncReminders } from "../../lib/reminders";
import { BodyCompChart } from "../../components/body-comp-chart";
import { ActivitySelector } from "../../components/activity-selector";
import { ComposeMealView } from "../../components/compose-meal-view";
import { RecentMeals } from "../../components/recent-meals";
import { UndoBar } from "../../components/undo-bar";
import { useUndo } from "../../lib/use-undo";
import { PresetPanel } from "../../components/preset-panel";
import { MealDetailModal } from "../../components/meal-detail-modal";
import { MacroGoalBar, buildMacroMarkers, ProteinQualityPill, type MacroMarker } from "../../components/macro-goal-bar";
import { NutritionContextStrip } from "../../components/nutrition-context-strip";
import { PrepSummary } from "../../components/prep-summary";
import { DietModeCard } from "../../components/diet-mode-card";
import { CheckinCard } from "../../components/checkin-card";
import { BodyFatCard } from "../../components/body-fat-card";
import { InjuryCard } from "../../components/injury-card";
import { TaperCard } from "../../components/taper-card";
import { HydrationCard } from "../../components/hydration-card";
import { ReviewsCard } from "../../components/reviews-card";
import { floorNote, goalDeficitText } from "../../lib/diet-mode";

/** 14-day daily-calories series for the adherence trend sparkline. */
function useCaloriesTrend() {
  const [series, setSeries] = useState<number[]>([]);
  useEffect(() => {
    let alive = true;
    fetchJson<{ calories?: number[] }>("/api/overview/trends")
      .then((d) => alive && setSeries((d.calories ?? []).filter((v) => isFinite(v))))
      .catch(() => {});
    return () => { alive = false; };
  }, []);
  return series;
}

const MACROS: { key: string; label: string; color: string; tKey: string; ceiling?: number }[] = [
  { key: "protein", label: "Protein", color: "#b17850", tKey: "target_protein" },
  { key: "carbs", label: "Carbs", color: "#6366b0", tKey: "target_carbs" },
  { key: "fat", label: "Fat", color: "#cbe896", tKey: "target_fat" },
  { key: "fiber", label: "Fiber", color: "#82d0c8", tKey: "target_fiber", ceiling: 60 },
] as const;

const SLOT_ORDER = ["breakfast", "lunch", "during_workout", "dinner", "pre_sleep"];
const slotLabel = (s: string) => s.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
// Meal-slot emojis, matching web meal-card.tsx SLOT_ICONS.
const SLOT_ICONS: Record<string, string> = {
  breakfast: "☀️", lunch: "🌤️", dinner: "🌙", pre_sleep: "🌙", during_workout: "🏃",
};

function mealName(m: SomaMeal, presets: Preset[] = []): string {
  const names = (m.items ?? []).map((i) => i.name).filter(Boolean) as string[];
  if (names.length) return names.slice(0, 3).join(", ") + (names.length > 3 ? "…" : "");
  // Rows logged before soma#857 carry no items; the preset they came from still has the name.
  const preset = m.preset_meal_id ? presets.find((p) => p.id === m.preset_meal_id) : undefined;
  if (preset?.name) return preset.name;
  return m.source ? slotLabel(m.source) : "Meal";
}

function shortMD(iso: string | null | undefined): string {
  if (!iso) return "?";
  const [y, mo, d] = iso.split("-").map(Number);
  return new Date(y, (mo ?? 1) - 1, d ?? 1).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}
/** A day's locked slots from storage (guarded: no-ops on native). */
function readLockedSlots(date: string): string[] {
  try {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem(`locked-slots-${date}`) : null;
    return raw ? (JSON.parse(raw) as string[]) : [];
  } catch { return []; }
}
function niceDate(iso: string): string {
  const [y, mo, d] = iso.split("-").map(Number);
  const dt = new Date(y, (mo ?? 1) - 1, d ?? 1);
  return dt.toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" });
}

/** Color a day's deficit against the daily goal: green = met the goal deficit,
 *  amber = a deficit but short of goal, red = a surplus (ate above burn). */
// The plan route's deficit is ate − burn: NEGATIVE when in deficit (good), positive
// is a surplus. Same sign convention as the web's trend table (#721).
function deficitTone(deficit: number, goalPerDay: number): string {
  if (deficit > 0) return "#e06060"; // surplus
  if (goalPerDay > 0 && deficit <= -goalPerDay) return "#6ad4a0"; // met goal
  if (goalPerDay > 0 && deficit < 0) return "#e0a458"; // short of goal
  return "#8a97a3";
}

function shiftDate(iso: string, days: number): string {
  const [y, mo, d] = iso.split("-").map(Number);
  const dt = new Date(y, (mo ?? 1) - 1, (d ?? 1) + days);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${dt.getFullYear()}-${p(dt.getMonth() + 1)}-${p(dt.getDate())}`;
}

export default function NutritionScreen() {
  const [DATE, setDATE] = useState(todayLocal());
  const isToday = DATE === todayLocal();
  // Plan ahead one day, not seven: decided 2026-09-11 (#873). Tomorrow's meals are
  // plans (meal_log.planned) until the day comes.
  const MAX_AHEAD_DAYS = 1;
  const isFuture = DATE > todayLocal();
  const isTomorrow = DATE === shiftDate(todayLocal(), 1);
  const { data, loading, error, refetch } = useSomaPlan(DATE);
  const { refreshing, onRefresh } = usePullRefresh(refetch);

  // Arriving from the widget: ?capture=1 focuses the box so the keyboard, and therefore its
  // microphone, is already up. A home-screen widget cannot take text or voice itself, so this
  // deep link is the whole of "say what you ate from the widget".
  const captureRef = useRef<TextInput>(null);
  // Bumped on every send so the status strip refetches at once. A counter, not a boolean,
  // because two sends in a row must both appear.
  const [captureVersion, setCaptureVersion] = useState(0);
  const { capture, tour } = useLocalSearchParams<{ capture?: string; tour?: string }>();
  // The guided tour (#1376), after the setup or from the settings screen.
  const router = useRouter();
  const scrollRef = useRef<ScrollView>(null);
  const tourTargets = useRef<Partial<Record<TourTarget, View | null>>>({});
  // A change of the food log can make a reminder needless, or needed again.
  useEffect(() => { if (data) void syncReminders(); }, [data]);
  useEffect(() => {
    if (capture === "1") {
      const t = setTimeout(() => captureRef.current?.focus(), 350);
      return () => clearTimeout(t);
    }
  }, [capture]);
  const { presets, ingredients, reload: reloadPresets } = usePresets();
  const { drinks } = useDrinks();
  const onboard = useOnboard();
  // Read again each time the plan is, so a meal just logged counts.
  const recentMeals = useRecentMeals(data);
  const [chosenTab, setTab] = useState<"Day" | "Trend">("Day");
  // The tour points at the Day tab.
  const tab = tour === "1" ? "Day" : chosenTab;
  const [logOpen, setLogOpen] = useState(false);
  const [slot, setSlot] = useState("lunch");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [delId, setDelId] = useState<number | null>(null);
  const [drinkOpen, setDrinkOpen] = useState(false);
  const [drinkBusy, setDrinkBusy] = useState<string | null>(null);
  const [closeOpen, setCloseOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const [closeStatus, setCloseStatus] = useState<string | null>(null);
  const [logMode, setLogMode] = useState<"preset" | "quick" | "compose">("preset");
  const [qName, setQName] = useState("");
  const [qCal, setQCal] = useState("");
  const [qP, setQP] = useState("");
  const [qC, setQC] = useState("");
  const [qF, setQF] = useState("");
  const [qBusy, setQBusy] = useState(false);
  const [skipBusy, setSkipBusy] = useState<string | null>(null);
  const [reopenBusy, setReopenBusy] = useState(false);
  const [copyBusy, setCopyBusy] = useState(false);
  const [delDrinkId, setDelDrinkId] = useState<number | null>(null);
  const [detailMeal, setDetailMeal] = useState<SomaMeal | null>(null);
  const [editMeal, setEditMeal] = useState<{ id: number; grams: Record<string, number> } | null>(null);
  // Preset scale/customize panel + live day-level meal preview.
  const [selectedPreset, setSelectedPreset] = useState<Preset | null>(null);
  const [presetMult, setPresetMult] = useState(1);
  const [presetLinked, setPresetLinked] = useState(true);
  const [presetSeed, setPresetSeed] = useState<Record<string, number> | null>(null);
  const [composePreview, setComposePreview] = useState<{ calories: number; protein: number; carbs: number; fat: number; fiber: number } | null>(null);
  // Slots the user has locked (won't be rebalanced). Persisted per-date via
  // guarded localStorage (works on Expo web; in-memory fallback on native).
  const [lockedSlots, setLockedSlots] = useState<Set<string>>(() => new Set(readLockedSlots(DATE)));
  const [rebalanceToast, setRebalanceToast] = useState<string | null>(null);
  // Reset per-day transient UI when the viewed day changes, and load that day's
  // locked slots from storage: adjusted during render (after every setter it
  // touches is declared), not in an effect.
  const [dayShown, setDayShown] = useState(DATE);
  if (dayShown !== DATE) {
    setDayShown(DATE);
    setCloseStatus(null); setLogMode("preset"); setLogOpen(false); setEditMeal(null); setDetailMeal(null); setRebalanceToast(null);
    setSelectedPreset(null); setPresetSeed(null); setComposePreview(null); setPresetMult(1);
    setLockedSlots(new Set(readLockedSlots(DATE)));
  }

  const plan = data?.plan;
  const consumed = data?.consumed;
  const remaining = data?.remaining;
  const adaptive = data?.adaptive;
  const adherence = data?.trend7d?.adherence;
  const days = data?.trend7d?.days ?? [];
  const bd = data?.breakdown;
  const meals = data?.meals ?? [];
  const skippedSlots = data?.skippedSlots ?? [];
  const loggedDrinks = data?.drinks ?? [];
  const dayClosed = closeStatus === "closed" || plan?.status === "closed";
  const caloriesTrend = useCaloriesTrend();
  const targetCal = bd?.adjustedTargets?.calories ?? (Number(plan?.target_calories) || 0);

  const availSlots = SLOT_ORDER.filter((s) => data?.slotBudgets?.[s] != null);
  const slots = availSlots.length ? availSlots : SLOT_ORDER.filter((s) => s !== "during_workout");
  // presets for the picker, ordered so the picked slot's meals surface first
  const pickerPresets = [...presets].sort((a, b) =>
    (a.meal_slot === slot ? 0 : 1) - (b.meal_slot === slot ? 0 : 1));

  function toggleLock(s: string) {
    setLockedSlots((prev) => {
      const next = new Set(prev);
      if (next.has(s)) next.delete(s); else next.add(s);
      try { if (typeof localStorage !== "undefined") localStorage.setItem(`locked-slots-${DATE}`, JSON.stringify([...next])); } catch { /* native */ }
      return next;
    });
  }
  // After a meal is logged, redistribute the unlocked later slots to hit the
  // calorie target (mirrors the web dashboard) and surface what moved.
  async function doRebalance(changedSlot: string) {
    const changes = await rebalanceMeals(DATE, changedSlot, Array.from(lockedSlots));
    if (changes.length > 0) {
      setRebalanceToast(changes.map((c) => `${c.ingredient} ${Math.round(c.from)}→${Math.round(c.to)}g`).join(", "));
      setTimeout(() => setRebalanceToast(null), 6000);
      refetch();
    }
  }

  // Reset the log modal's transient state (previews, selected preset, seed).
  function resetLogState() {
    setEditMeal(null); setSelectedPreset(null); setPresetSeed(null); setComposePreview(null); setPresetMult(1);
  }
  function closeLog() { setLogOpen(false); resetLogState(); }
  // Open the log modal for a slot from a clean Presets tab. Without this the modal reopened in
  // whatever mode the last log used, with the previous compose still in it (soma#858).
  // Every change to the day can be taken back for a few seconds (#1375).
  const undo = useUndo();
  const offerUndo = (label: string, action: () => Promise<boolean>) =>
    undo.offer(label, async () => { const ok = await action(); refetch(); return ok; });
  const offerRemove = (name: string, id: number) => offerUndo(`${name} logged`, async () => (await deleteMeal(id)) != null);

  function openLog(s: string) { resetLogState(); setLogMode("preset"); setSlot(s); setLogOpen(true); }
  // Switch log mode from the tab buttons — clears any in-flight preview/preset.
  function setMode(m: "preset" | "quick" | "compose") { resetLogState(); setLogMode(m); }

  async function onLogSelectedPreset() {
    if (!selectedPreset) return;
    const s = slot;
    setBusyId(selectedPreset.id);
    const id = await logPresetMeal(DATE, s, selectedPreset, presetMult);
    setBusyId(null);
    if (id != null) { offerRemove(selectedPreset.name, id); closeLog(); refetch(); doRebalance(s); }
  }
  // "Customize" a preset — seed the compose view with its (scaled) grams.
  function onCustomizePreset() {
    if (!selectedPreset) return;
    const seed: Record<string, number> = {};
    for (const it of presetItems(selectedPreset)) seed[it.ingredient_id] = Math.round(it.grams * presetMult);
    setSelectedPreset(null); setComposePreview(null);
    setPresetSeed(seed);
    setLogMode("compose");
  }
  async function onDetailDelete() {
    if (!detailMeal) return;
    setDelId(detailMeal.id);
    const s = detailMeal.meal_slot;
    const gone = await deleteMeal(detailMeal.id);
    setDelId(null);
    if (!gone) return;
    const { row } = gone;
    if (row) offerUndo(`${slotLabel(s)} meal deleted`, () => restoreLog({ meals: [row] }));
    setDetailMeal(null);
    refetch();
  }
  function onEditMeal(m: SomaMeal) {
    const g: Record<string, number> = {};
    for (const it of m.items ?? []) {
      if (it.ingredient_id && it.grams) g[it.ingredient_id] = Math.round(it.grams);
    }
    setSelectedPreset(null); setPresetSeed(null); setComposePreview(null);
    setEditMeal({ id: m.id, grams: g });
    setSlot(m.meal_slot);
    setLogMode("compose");
    setDetailMeal(null);
    setLogOpen(true);
  }
  async function onQuickAdd() {
    setQBusy(true);
    const id = await quickAddMeal(DATE, slot, {
      name: qName.trim(),
      calories: Number(qCal) || 0,
      protein: Number(qP) || 0,
      carbs: Number(qC) || 0,
      fat: Number(qF) || 0,
    });
    setQBusy(false);
    if (id != null) {
      offerRemove(qName.trim() || "Custom food", id);
      // The preset and compose paths close the modal on success; quick add now does too (#859).
      closeLog();
      setQName(""); setQCal(""); setQP(""); setQC(""); setQF("");
      refetch();
      doRebalance(slot);
    }
  }
  async function onSkip(s: string) {
    setSkipBusy(s);
    const was = skippedSlots.includes(s);
    const ok = await skipSlot(DATE, s, !was);
    setSkipBusy(null);
    if (!ok) return;
    offerUndo(was ? `${slotLabel(s)} no longer skipped` : `${slotLabel(s)} skipped`, () => skipSlot(DATE, s, was));
    refetch();
  }
  async function onReopen() {
    setReopenBusy(true);
    const ok = await reopenDay(DATE);
    setReopenBusy(false);
    if (ok) { setCloseStatus(null); refetch(); }
  }
  async function copyFrom(day: string) {
    setCopyBusy(true);
    const copied = await copyDay(day, DATE);
    setCopyBusy(false);
    if (!copied) return;
    if (copied.added.length) offerUndo("Meals copied", () => restoreLog({ meals: copied.replaced, remove_meals: copied.added }));
    refetch();
  }
  const onCopyYesterday = () => copyFrom(shiftDate(DATE, -1));
  const onCopyToday = () => copyFrom(todayLocal());
  async function onLogDrink(key: string) {
    setDrinkBusy(key);
    const id = await logDrink(DATE, key);
    setDrinkBusy(null);
    if (id == null) return;
    offerUndo(`${drinks.find((d) => d.key === key)?.name ?? "Drink"} logged`, async () => (await deleteDrink(id)) != null);
    refetch();
  }
  async function onDeleteDrink(id: number) {
    setDelDrinkId(id);
    const gone = await deleteDrink(id);
    setDelDrinkId(null);
    if (!gone) return;
    const { row } = gone;
    if (row) offerUndo(`${String(row.name)} deleted`, () => restoreLog({ drinks: [row] }));
    refetch();
  }
  async function onCloseDay() {
    setClosing(true);
    const status = await closeDay(DATE);
    setClosing(false);
    setCloseStatus(status);
    if (status === "closed") offerUndo("Day closed", async () => { const ok = await reopenDay(DATE); if (ok) setCloseStatus(null); return ok; });
    if (status) { setCloseOpen(false); refetch(); }
  }

  const burnRow = (label: string, value?: number, opts?: { amber?: boolean; bold?: boolean; note?: string }) =>
    value == null ? null : (
      <View className="py-1">
        <View className="flex-row items-center justify-between">
          <Text variant={opts?.bold ? "body" : "caption"} className={opts?.bold ? "text-text" : "text-text-secondary"}>{label}</Text>
          <Text variant={opts?.bold ? "body" : "caption"} className={`tabular-nums ${opts?.amber ? "text-warm" : opts?.bold ? "text-teal" : "text-text"}`}>
            {Math.round(value)} kcal
          </Text>
        </View>
        {opts?.note ? <Text variant="micro" className="text-text-muted">{opts.note}</Text> : null}
      </View>
    );

  // ⛔ `runActual` IS A FLAG, NOT A FIGURE. It is true when the run really happened, and the
  // calories are in `runCalories`. Summing the flag added 1 instead of 222 to a day's burn, so this
  // fallback was 221 kcal short. It never showed because the API does send `totalBurn`, which is
  // the only reason this was invisible rather than wrong on screen.
  const totalBurn = bd?.totalBurn ?? (
    (bd?.bmr ?? 0) + (bd?.stepCalories ?? 0) + runKcal(bd) + (bd?.gymCalories ?? 0)
  );

  // Live day-level meal preview: the in-progress preset (base x scale) or compose
  // meal, folded into remaining kcal + macro bars so the user sees the impact
  // before logging — the web dashboard's preview plumbing, on mobile.
  const previewTotals = logOpen
    ? logMode === "preset" && selectedPreset
      ? (() => {
          const b = presetBaseMacros(selectedPreset);
          return { calories: b.calories * presetMult, protein: b.protein * presetMult, carbs: b.carbs * presetMult, fat: b.fat * presetMult, fiber: b.fiber * presetMult };
        })()
      : logMode === "compose" ? composePreview : null
    : null;
  const previewActive = !!previewTotals && previewTotals.calories > 0;

  // The live "day after this meal" strip: 5 stacked bars (kcal + P/C/F/Fi). Each
  // shows the already-eaten portion dimmer + this meal stacked on top, over the
  // research goalposts (kcal bar adds a goal soft-ceiling + burn hard-ceiling).
  const renderDayStrip = (preview: { calories: number; protein: number; carbs: number; fat: number; fiber: number }) => {
    const t = {
      protein: bd?.adjustedTargets?.protein ?? (Number(plan?.target_protein) || 0),
      carbs: bd?.adjustedTargets?.carbs ?? (Number(plan?.target_carbs) || 0),
      fat: bd?.adjustedTargets?.fat ?? (Number(plan?.target_fat) || 0),
      fiber: bd?.adjustedTargets?.fiber ?? (Number(plan?.target_fiber) || 0),
    };
    const marks = buildMacroMarkers(Number(bd?.weightKg) || 0, t);
    const kcalMarkers: MacroMarker[] = [];
    if (targetCal > 0) kcalMarkers.push({ value: targetCal, label: "goal", kind: "softCeiling", optimal: true, description: "Daily deficit target" });
    if ((totalBurn ?? 0) > 0) kcalMarkers.push({ value: totalBurn, label: "burn", kind: "hardCeiling", description: "Total burn — past this is surplus" });
    const c = consumed as Record<string, number> | undefined;
    const bars: { key: string; label: string; color: string; target: number; markers: MacroMarker[]; unit: string }[] = [
      { key: "calories", label: "Calories", color: "#77c8d1", target: targetCal, markers: kcalMarkers, unit: "" },
      ...MACROS.map((m) => ({ key: m.key, label: m.label, color: m.color, target: t[m.key as keyof typeof t], markers: marks[m.key as keyof typeof marks], unit: "g" })),
    ];
    return bars.map((b) => {
      const base = c?.[b.key] ?? 0;
      const cur = base + ((preview as Record<string, number>)[b.key] ?? 0);
      return <MacroGoalBar key={b.key} label={b.label} current={cur} base={base} target={b.target} color={b.color} markers={b.markers} unit={b.unit} />;
    });
  };

  // Render the 4 macro goal bars; `extra` folds an in-progress meal's macros in.
  const renderMacroBars = (extra?: { protein: number; carbs: number; fat: number; fiber: number } | null) => {
    const t = {
      protein: bd?.adjustedTargets?.protein ?? (Number(plan?.target_protein) || 0),
      carbs: bd?.adjustedTargets?.carbs ?? (Number(plan?.target_carbs) || 0),
      fat: bd?.adjustedTargets?.fat ?? (Number(plan?.target_fat) || 0),
      fiber: bd?.adjustedTargets?.fiber ?? (Number(plan?.target_fiber) || 0),
    };
    const marks = buildMacroMarkers(Number(bd?.weightKg) || 0, t);
    return MACROS.map((m) => {
      const eaten = ((consumed as Record<string, number> | undefined)?.[m.key] ?? 0) + (extra ? (extra as Record<string, number>)[m.key] ?? 0 : 0);
      return (
        <MacroGoalBar
          key={m.key}
          label={m.label}
          current={eaten}
          target={t[m.key as keyof typeof t]}
          color={m.color}
          markers={marks[m.key as keyof typeof marks]}
        />
      );
    });
  };

  // No nutrition profile yet → run the setup wizard instead of the dashboard.
  if (!onboard.loading && !onboard.hasProfile && onboard.bootstrap) {
    return <NutritionOnboarding bootstrap={onboard.bootstrap} onDone={() => { onboard.refetch(); refetch(); router.setParams({ tour: "1" }); }} />;
  }

  return (
    <View className="flex-1 bg-base">
    <ScrollView
      ref={scrollRef}
      className="flex-1 bg-base"
      contentContainerClassName="items-center px-5 py-6"
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#77c8d1" colors={["#77c8d1"]} />}
    >
      <View className="w-full max-w-2xl gap-4">
        {/* Say what you ate. First thing on the screen, and the target of the widget's deep link. */}
        <View ref={(v) => { tourTargets.current.capture = v; }} collapsable={false}>
        <MealCaptureInput ref={captureRef} slot={slotForHour(new Date().getHours())} onCaptured={() => { setCaptureVersion((v) => v + 1); void onRefresh(); }} />
        </View>
        {/* Where those sentences got to. It matters more here than on the website, because a
            capture from the phone is processed later by the Mac rather than in the request. */}
        <MealCaptureStatus date={DATE} version={captureVersion} />

        <View className="w-full flex-row items-center justify-between">
          <Button label="‹" variant="ghost" size="sm" onPress={() => setDATE((d) => shiftDate(d, -1))} />
          <View className="flex-row items-center gap-2">
            <Text variant="title">{isToday ? "Today" : isTomorrow ? "Tomorrow" : niceDate(DATE)}</Text>
            {dayClosed ? <Badge label="Closed" tone="success" /> : <Badge label="Nutrition" tone="teal" />}
          </View>
          <Button label="›" variant="ghost" size="sm" disabled={DATE >= shiftDate(todayLocal(), MAX_AHEAD_DAYS)} onPress={() => setDATE((d) => shiftDate(d, 1))} testID="day-next" />
        </View>
        {(!isToday || dayClosed || (meals.length === 0 && !dayClosed)) ? (
          <View className="flex-row flex-wrap items-center justify-center gap-2">
            {!isToday ? (
              <Button label="Jump to today" variant="ghost" size="sm" onPress={() => setDATE(todayLocal())} />
            ) : null}
            {dayClosed ? (
              <Button label={reopenBusy ? "…" : "Reopen day"} variant="ghost" size="sm" disabled={reopenBusy} onPress={onReopen} />
            ) : null}
            {meals.length === 0 && !dayClosed && !isFuture ? (
              <Button label={copyBusy ? "…" : "Copy yesterday"} variant="ghost" size="sm" disabled={copyBusy} onPress={onCopyYesterday} />
            ) : null}
            {isFuture && !dayClosed ? (
              <Button label={copyBusy ? "…" : "Copy today"} variant="ghost" size="sm" disabled={copyBusy} onPress={onCopyToday} testID="copy-today" />
            ) : null}
          </View>
        ) : null}

        {error ? (
          <Card><Text variant="body" className="text-danger">Couldn&apos;t reach soma: {error}</Text></Card>
        ) : null}

        <Card variant="glow" className="gap-4">
          <SegmentedControl options={["Day", "Trend"] as const} value={tab} onChange={setTab} />
          <View ref={(v) => { tourTargets.current["day-total"] = v; }} collapsable={false} className="items-center gap-1">
            {plan ? (() => {
              const left = remaining?.calories ?? 0;
              const over = left < 0;
              return (
                <>
                  {/* ⛔ Only blank this when there is genuinely nothing to show. `loading` alone
                      made the headline flash "…" on EVERY refresh, including the one that runs
                      after each capture, above a subtitle still reading "1,327 of 1,563 eaten". */}
                  <Text variant="display" style={over ? { color: "#e06060" } : undefined}>
                    {remaining == null ? "…" : over ? `+${Math.abs(Math.round(left)).toLocaleString()}` : Math.round(left).toLocaleString()}
                  </Text>
                  <Text variant="caption" className="text-text-muted">
                    {over ? "over goal" : "kcal left"} · {(consumed?.calories ?? 0).toLocaleString()} of {targetCal.toLocaleString()} eaten
                  </Text>
                </>
              );
            })() : (
              <>
                <Text variant="display">{consumed == null ? "…" : (consumed.calories ?? 0).toLocaleString()}</Text>
                <Text variant="caption" className="text-text-muted">
                  {loading ? "" : "No plan for this day. Targets exist from the first time today or a future day is opened; a past day that was never opened stays without one."}
                </Text>
              </>
            )}
          </View>

          {/* Energy budget bar: eaten vs goal (ceiling marker) on the total-burn scale, with the live deficit */}
          {plan && (bd?.totalBurn ?? 0) > 0 ? (() => {
            const totalBurn = bd?.totalBurn ?? 0;
            const consumedCal = consumed?.calories ?? 0;
            const goalIntake = targetCal;
            const deficitGoal = bd?.deficit ?? 0;
            const eatPct = Math.min(100, (consumedCal / totalBurn) * 100);
            const goalPct = Math.min(99.5, (goalIntake / totalBurn) * 100);
            const currentDeficit = consumedCal - totalBurn;
            const overGoal = consumedCal > goalIntake;
            return (
              <View className="gap-1">
                <View className="relative h-2.5 overflow-hidden rounded-full" style={{ backgroundColor: "#16242c" }}>
                  <View className="absolute left-0 top-0 h-full rounded-full" style={{ width: `${eatPct}%`, backgroundColor: overGoal ? "#e0a458" : "#77c8d1" }} />
                  <View className="absolute top-0 h-full" style={{ left: `${goalPct}%`, width: 2, backgroundColor: "#6ad4a0" }} />
                </View>
                <View className="flex-row justify-between">
                  <Text variant="micro" className="text-text-muted">{goalIntake.toLocaleString()} goal{goalDeficitText(deficitGoal)}</Text>
                  <Text variant="micro" className="text-text-muted">{totalBurn.toLocaleString()} burn</Text>
                </View>
                {/* A deficit is a claim about today; make it only when today is
                    observed. With nothing logged, eaten − burn is a fabricated
                    green number, the exact "assumes I'm in deficit" complaint
                    (#698/#714). Same rule as the web hero. */}
                {(() => {
                  const logged = new Set(meals.filter((m) => Number(m.calories) > 0).map((m) => String(m.meal_slot)));
                  const loggedSlotCount = ["breakfast", "lunch", "dinner", "pre_sleep"].filter(
                    (s) => logged.has(s) || skippedSlots.includes(s),
                  ).length;
                  // Observed = closed by hand or every slot logged or skipped (soma#891);
                  // the route says which. Without it, the older three-slot floor.
                  const todayObserved = dayClosed || (data?.deficitEstimate ? data.deficitEstimate.source === "observed" : loggedSlotCount >= 3);
                  if (todayObserved) {
                    return (
                      <Text variant="micro" style={{ color: currentDeficit <= 0 ? "#6ad4a0" : "#f2868c" }} testID="hero-deficit">
                        {currentDeficit <= 0
                          ? `${Math.abs(Math.round(currentDeficit)).toLocaleString()} kcal current deficit`
                          : `+${Math.round(currentDeficit).toLocaleString()} kcal surplus`}
                      </Text>
                    );
                  }
                  // Not observed, but the scale knows the rate: say the estimate, marked
                  // as one, and between which weigh-ins it comes from (soma#891).
                  const est = data?.deficitEstimate && (data.deficitEstimate.source === "partial" || data.deficitEstimate.source === "extrapolated") ? data.deficitEstimate : null;
                  if (est) {
                    return (
                      <View testID="hero-deficit-estimate">
                        <Text variant="micro" style={{ color: est.deficit <= 0 ? "#6ad4a0cc" : "#f2868ccc" }}>
                          ~{Math.abs(Math.round(est.deficit)).toLocaleString()} kcal estimated {est.deficit <= 0 ? "deficit" : "surplus"}
                        </Text>
                        <Text variant="micro" className="text-text-muted">
                          {loggedSlotCount === 0 ? "nothing logged yet" : `${loggedSlotCount} of 4 meals logged`} · rest extrapolated between {shortMD(est.intervalStart)} and {shortMD(est.intervalEnd)}
                        </Text>
                      </View>
                    );
                  }
                  return (
                    <Text variant="micro" className="text-text-muted" testID="hero-not-observed">
                      {loggedSlotCount === 0
                        ? "nothing logged yet · deficit unknown"
                        : `${Math.round(consumedCal).toLocaleString()} eaten so far · ${loggedSlotCount} of 4 meals logged · deficit unknown`}
                    </Text>
                  );
                })()}
                {/* The scale, whenever logging is not carrying the week. */}
                {data?.weightTrendPrimary && data?.weightTrend ? (
                  <Text variant="micro" className="text-text-muted" testID="hero-weight-trend">
                    Scale: {data.weightTrend.basis}
                  </Text>
                ) : null}
              </View>
            );
          })() : null}

          {plan ? (
            <View className="gap-2.5">
              {renderMacroBars()}
              <Text variant="micro" className="text-text-muted">
                {(bd?.weightKg ?? 0) > 0
                  ? "Protein & fat ticks are g/kg tiers · green = optimal · red = ceiling"
                  : "green = optimal target · red = ceiling"}
              </Text>
            </View>
          ) : null}
        </Card>

        {tab === "Day" && isToday ? <NutritionContextStrip /> : null}

        {tab === "Day" ? (
          <>
            {/* Today's activity — the inputs that drive the day's burn (locked once closed) */}
            {plan && !dayClosed ? (
              <ActivitySelector
                date={DATE}
                runEnabled={data?.runEnabled ?? true}
                plannedRunKm={Number(plan?.planned_run_km) || 0}
                expectedSteps={bd?.expectedSteps ?? (Number(plan?.expected_steps) || 8000)}
                selectedWorkouts={data?.selectedWorkouts ?? []}
                runDistanceKm={bd?.runDistanceKm ?? 0}
                onChanged={refetch}
              />
            ) : null}

            {/* Burn breakdown — why today's target is what it is */}
            {bd ? (
              <Card className="gap-0.5">
                <Text variant="eyebrow" className="mb-1">Burn breakdown</Text>
                {burnRow("Passive (BMR)", bd.bmr)}
                {burnRow(
                  `Steps${bd.actualSteps ? ` · ${bd.actualSteps.toLocaleString()}` : ""}`,
                  bd.stepCalories,
                  { note: [bd.expectedSteps ? `${bd.expectedSteps.toLocaleString()} expected` : null, "excl. run steps"].filter(Boolean).join(" · ") },
                )}
                {bd.runEnabled ? burnRow(
                  `Run${runIsPlanned(bd) ? " (planned)" : ""}`,
                  // ⛔ `runKcal(bd)`, never `bd.runActual`. That field is a FLAG; passing it here
                  // rendered his 222 kcal run as "1 kcal". The choice lives in `burn-row.ts` so a
                  // test can hold it, which is what this screen cannot have.
                  runKcal(bd),
                  {
                    amber: runIsPlanned(bd),
                    note: [
                      bd.runActualDistKm ? `${bd.runActualDistKm.toFixed(1)} km actual` : (bd.runDistanceKm ?? 0) > 0 ? `${(bd.runDistanceKm ?? 0).toFixed(1)} km planned` : null,
                      runPredictionNote(bd),
                    ].filter(Boolean).join(" · ") || undefined,
                  },
                ) : null}
                {/* Gym — itemized per workout when the breakdown is available */}
                {bd.gymBreakdown && bd.gymBreakdown.length ? (
                  bd.gymBreakdown.map((g, i) => (
                    <View key={i}>
                      {burnRow(
                        `🏋 ${g.title}`,
                        // `actual` is a flag, not a number: a predicted workout used to render as 0 kcal (soma#861)
                        g.calories ?? g.predicted ?? 0,
                        { note: !g.actual && g.predicted != null ? `~${Math.round(g.predicted)} kcal predicted` : undefined },
                      )}
                    </View>
                  ))
                ) : burnRow("Gym", bd.gymCalories)}
                {(bd.drinkCalories ?? 0) > 0 ? burnRow("Drinks", bd.drinkCalories, { amber: true }) : null}
                {burnRow("Total burn", totalBurn, { bold: true })}
                {/* The energy floor (#1334): the line and why, as on the web breakdown. */}
                {bd.floor && bd.floor.breach !== "none" ? (
                  <View testID="energy-floor">
                    {burnRow(bd.floor.breach === "hard" ? "Energy floor (target raised)" : "Resting burn (target below)", bd.floor.breach === "hard" ? bd.floor.hardFloor : bd.floor.softFloor, { amber: true })}
                    <Text variant="micro" className="text-text-muted">{floorNote(bd.floor, bd.deficit, bd.deficitPlanned)}</Text>
                  </View>
                ) : null}
              </Card>
            ) : null}

            {/* Morning check-in (#1344): four answers, the day before's effort, and the monthly screening. */}
            <CheckinCard date={DATE} />

            {/* Diet mode, each mode's number and the safety rails (#1334), as on the web page. */}
            <DietModeCard onChanged={refetch} />

            {/* The rest of the web page's phase 6 cards (#1344), in its order: body fat and water,
                injury, race taper, water and sodium, and how it went. */}
            <BodyFatCard today={todayLocal()} />
            <InjuryCard today={todayLocal()} />
            <TaperCard date={DATE} />
            <HydrationCard date={DATE} />
            <ReviewsCard />

            {/* Engagement + the scale (#698/#714). When the week is not fully
                logged the scale leads and the log-derived numbers are hidden
                rather than shown as a deficit computed from nothing. */}
            {data?.engagement ? (
              <Card className="gap-1" testID="nutrition-engagement">
                <View className="flex-row items-center justify-between">
                  <Text variant="eyebrow">{data.weightTrendPrimary ? "Scale" : "This week"}</Text>
                  <Text variant="micro" className="text-text-muted" testID="nutrition-engagement-basis">{data.engagement.basis}</Text>
                </View>
                {data.weightTrend ? (
                  <View className="flex-row justify-between gap-3">
                    <Text variant="caption" className="text-text-secondary">{data.weightTrend.kgPerWindow != null ? "Weight trend" : "Weight"}</Text>
                    <Text
                      variant="caption"
                      className="tabular-nums flex-1 text-right"
                      style={{ color: data.weightTrend.kgPerWindow == null ? "#8a97a3" : data.weightTrend.kgPerWindow < 0 ? "#6ad4a0" : data.weightTrend.kgPerWindow > 0 ? "#e0a458" : "#e6edf3" }}
                      testID="nutrition-weight-trend"
                    >
                      {data.weightTrend.basis}
                    </Text>
                  </View>
                ) : null}
                {data.engagement.state === "absent" ? (
                  <Text variant="caption" className="text-text-muted" testID="nutrition-not-tracking">
                    Not tracking meals this week. Weigh in to keep the trend honest.
                  </Text>
                ) : null}
                {data.engagement.state === "partial" ? (
                  <Text variant="caption" className="text-text-muted" testID="nutrition-partial">
                    Partly logged. Weekly totals show after {data.engagement.weekFloorDays ?? 3} full days; skip a meal you did not eat so the day counts.
                  </Text>
                ) : null}
              </Card>
            ) : null}

            {/* Adaptive (display-only) — the server already nulls it unless the week is complete */}
            {adaptive && (adaptive.driftFlag || adaptive.dietBreakLevel !== "none") ? (
              <Card className="gap-1">
                <Text variant="eyebrow">Adaptive</Text>
                {adaptive.dietBreakLevel !== "none" ? (
                  <View className="flex-row justify-between">
                    <Text variant="caption" className="font-semibold text-warning">Diet break {adaptive.dietBreakLevel}</Text>
                    <Text variant="caption" className="text-text-muted tabular-nums">{adaptive.deficitDurationDays}d in deficit</Text>
                  </View>
                ) : null}
                {adaptive.driftFlag ? (
                  <Text variant="caption" className="text-warning">TDEE drift: ~{Math.round(adaptive.effectiveTdee)} vs {Math.round(adaptive.reportedTdee)}</Text>
                ) : null}
                <Text variant="micro">Informational — your targets are unchanged.</Text>
              </Card>
            ) : null}

            {/* Rebalance toast — what moved after the last log */}
            {rebalanceToast ? (
              <Card className="gap-1" style={{ backgroundColor: "#16241b" }}>
                <View className="flex-row items-center justify-between">
                  <Text variant="eyebrow" style={{ color: "#6ad4a0" }}>Rebalanced later meals</Text>
                  <Pressable onPress={() => setRebalanceToast(null)} hitSlop={8}><Text variant="micro" className="text-text-muted">✕</Text></Pressable>
                </View>
                <Text variant="caption" className="text-text-secondary">{rebalanceToast}</Text>
              </Card>
            ) : null}

            {/* Day prep list — raw ingredients to cook, grouped across meals */}
            <PrepSummary meals={meals} ingredients={ingredients} />

            {/* Per-slot meal cards — logged meals + delete + quick-log + skip */}
            {slots.map((s, i) => {
              const slotMeals = meals.filter((m) => m.meal_slot === s);
              const budget = data?.slotBudgets?.[s]?.calories ?? 0;
              const eatenInSlot = slotMeals.reduce((sum, m) => sum + (m.calories ?? 0), 0);
              const isSkipped = skippedSlots.includes(s);
              // Every slot stays on screen: hiding a slot with no budget left meant its meal could not be
              // logged on the phone at all (soma#877). The web shows a zero budget instead.
              return (
                <View key={s} ref={i === 0 ? (v) => { tourTargets.current.meals = v; } : undefined} collapsable={false}>
                <Card className="gap-2">
                  <View className="flex-row items-center justify-between">
                    <View className="flex-row items-center gap-2">
                      <Text variant="title">{SLOT_ICONS[s] ? `${SLOT_ICONS[s]} ` : ""}{slotLabel(s)}</Text>
                      {slotMeals.length > 0 && !isSkipped && !dayClosed ? (
                        <Pressable onPress={() => toggleLock(s)} hitSlop={8}>
                          <View className="rounded-full px-2 py-0.5" style={{ backgroundColor: lockedSlots.has(s) ? "#e0a45822" : "#142530" }}>
                            <Text variant="micro" style={{ color: lockedSlots.has(s) ? "#e0a458" : "#8aa0ac" }}>
                              {lockedSlots.has(s) ? "🔒 Locked" : "Lock"}
                            </Text>
                          </View>
                        </Pressable>
                      ) : null}
                    </View>
                    {isSkipped ? (
                      <Badge label="Skipped" tone="neutral" />
                    ) : (
                      <Text variant="caption" className="tabular-nums text-text-muted">
                        {budget > 0 ? `${Math.round(eatenInSlot)} / ${Math.round(budget)} kcal` : `${Math.round(eatenInSlot)} kcal · no budget left`}
                      </Text>
                    )}
                  </View>
                  {isSkipped ? (
                    <Button label={skipBusy === s ? "…" : "Un-skip"} variant="ghost" size="sm" className="self-start" disabled={skipBusy != null} onPress={() => onSkip(s)} />
                  ) : (
                    <>
                      {budget > 0 ? <ProgressBar pct={Math.min(eatenInSlot / budget, 1)} color={eatenInSlot > budget ? "#e0a458" : "#77c8d1"} /> : null}
                      {slotMeals.map((m) => (
                        <Pressable key={m.id} onPress={() => setDetailMeal(m)} className="flex-row items-center gap-2 border-b border-border-subtle py-1.5">
                          <View className="flex-1">
                            <View className="flex-row items-center gap-1.5">
                              <Text variant="body" className="text-text" numberOfLines={1} style={{ flexShrink: 1 }}>{mealName(m, presets)}</Text>
                              {m.planned ? <Badge label="planned" tone="neutral" /> : null}
                              <ProteinQualityPill grams={m.protein} weightKg={bd?.weightKg} />
                            </View>
                            <Text variant="micro" className="tabular-nums">
                              {Math.round(m.calories)} kcal · P{Math.round(m.protein)} C{Math.round(m.carbs)} F{Math.round(m.fat)}
                            </Text>
                          </View>
                          <Text variant="body" className="text-text-muted">›</Text>
                        </Pressable>
                      ))}
                      {!dayClosed && slotMeals.length === 0 ? (
                        <Text variant="micro" className="text-center" style={{ color: "#60a5fa" }}>Drink 500ml water 30 min before eating</Text>
                      ) : null}
                      {!dayClosed && slotMeals.length === 0 ? (
                        <RecentMeals meals={recentMeals[s] ?? []} date={DATE} slot={s} limit={3} onLogged={(id, name) => { offerRemove(name, id); refetch(); void doRebalance(s); }} />
                      ) : null}
                      {!dayClosed ? (
                        <View className="flex-row gap-2 self-start">
                          <Button label={`+ Log ${slotLabel(s)}`} variant="secondary" size="sm" onPress={() => openLog(s)} />
                          {slotMeals.length === 0 ? (
                            <Button label={skipBusy === s ? "…" : "Skip"} variant="ghost" size="sm" disabled={skipBusy != null} onPress={() => onSkip(s)} />
                          ) : null}
                        </View>
                      ) : null}
                    </>
                  )}
                </Card>
                </View>
              );
            })}

            {closeStatus ? (
              <View className="flex-row items-center justify-center">
                <Badge label={closeStatus === "closed" ? "Day closed" : "Already closed"} tone="success" />
              </View>
            ) : null}

            {!dayClosed ? (
              <View ref={(v) => { tourTargets.current["close-day"] = v; }} collapsable={false} className="flex-row gap-3">
                <Button label="Log a drink" variant="secondary" className="flex-1" onPress={() => setDrinkOpen(true)} />
                <Button label="Close day" variant="secondary" className="flex-1" onPress={() => setCloseOpen(true)} />
              </View>
            ) : (
              <View className="flex-row items-center justify-center gap-2">
                <Text variant="micro" className="text-text-muted">Day closed.</Text>
                <Button label={reopenBusy ? "…" : "Reopen to edit"} variant="ghost" size="sm" disabled={reopenBusy} onPress={onReopen} />
              </View>
            )}
          </>
        ) : (
          <>
            {/* Trend tab — body-composition trajectory, then adherence + 7-day table */}
            <BodyCompChart visible={tab === "Trend"} />
            {adherence && data?.engagement?.state === "complete" ? (
              <Card className="gap-2">
                <Text variant="eyebrow">Weekly adherence</Text>
                <ProgressBar pct={Math.min(adherence.ratio, 1)} color="#6ad4a0" />
                <View className="flex-row justify-between">
                  <Text variant="caption" className="text-text-secondary tabular-nums">{adherence.weeklyActual} / {adherence.weeklyGoal} kcal</Text>
                  <Text variant="caption" className="text-warning tabular-nums">{adherence.status.replace(/_/g, " ")} · {Math.round(adherence.ratio * 100)}%</Text>
                </View>
                {caloriesTrend.length >= 2 ? (
                  <View className="mt-1 gap-1">
                    <Text variant="micro" className="text-text-muted">14-day calories</Text>
                    <Sparkline data={caloriesTrend} color="#b17850" height={28} baseline />
                  </View>
                ) : null}
              </Card>
            ) : null}

            {days.length ? (() => {
              const goalPerDay = Number(data?.trend7d?.goalDeficit) || 0;
              const sumAte = days.reduce((s, d) => s + (d.ate || 0), 0);
              const sumBurn = days.reduce((s, d) => s + (d.burn || 0), 0);
              const totalActual = data?.trend7d?.totalDeficit != null
                ? Number(data.trend7d.totalDeficit)
                : days.reduce((s, d) => s + (d.deficit || 0), 0);
              const goalTotal = goalPerDay * (data?.trend7d?.closedDays ?? days.length);
              return (
                <Card className="gap-0.5">
                  <View className="flex-row justify-between pb-1">
                    <Text variant="eyebrow">7-day trend</Text>
                    <Text variant="micro" className="text-text-muted">
                      ate / burn · deficit{goalPerDay > 0 ? ` · goal −${Math.round(goalPerDay)}/day` : ""}
                    </Text>
                  </View>
                  {days.map((d) => {
                    // Same three readings as the web table (#703/#717/#721): a day with
                    // nothing logged shows "–"; an open day (today or never closed) shows
                    // its running log in parentheses; only a counted day earns a colour.
                    // Since soma#891 a day that was not fully logged is estimated from the
                    // scale: "~" marks it and the row is greyed; only a day nothing can be
                    // said about shows a dash.
                    const src = d.source ?? (d.counted ? "observed" : "unknown");
                    const est = src === "extrapolated" || src === "partial";
                    const unobserved = src === "unknown" && (d.coverage ?? 0) === 0 && !(d.ate > 0);
                    const open = !d.closed;
                    const counted = d.counted === true && !est;
                    const sign = d.deficit > 0 ? "+" : "";
                    const ateText = unobserved ? "–" : est ? `~${Math.round(d.ate)}` : open ? `(${Math.round(d.ate)})` : String(Math.round(d.ate));
                    const defText = unobserved ? "–" : est ? `~${sign}${Math.round(d.deficit)}` : `${open ? "(" : ""}${sign}${Math.round(d.deficit)}${open ? ")" : ""}`;
                    return (
                      <View key={d.date} className="flex-row items-center justify-between border-b border-border-subtle py-1.5" testID={`trend-row-${d.date}`}>
                        <Text variant="caption" className={d.isToday ? "font-semibold text-teal" : est ? "text-text-muted" : "text-text-secondary"}>
                          {niceDate(d.date).replace(/,.*/, "").slice(0, 3)} {d.date.slice(8)}
                        </Text>
                        <Text variant="caption" className="tabular-nums text-text-muted">{ateText} / {Math.round(d.burn)}</Text>
                        <Text variant="caption" className="w-16 text-right tabular-nums" style={{ color: counted ? deficitTone(d.deficit, goalPerDay) : "#8a97a3" }}>
                          {defText}
                        </Text>
                      </View>
                    );
                  })}
                  {/* A total over a partly logged week is not a week's deficit (#699/#703). */}
                  {(data?.engagement?.state === "complete" || days.every((d) => d.counted)) && (data?.trend7d?.closedDays ?? 0) > 0 ? (
                    <View className="flex-row items-center justify-between pt-1.5">
                      <Text variant="caption" className="font-semibold text-text">Total ({data?.trend7d?.closedDays}d{days.some((d) => d.source === "extrapolated" || d.source === "partial") ? " ~" : ""})</Text>
                      <Text variant="caption" className="tabular-nums text-text-muted">{Math.round(sumAte)} / {Math.round(sumBurn)}</Text>
                      <Text variant="caption" className="w-16 text-right font-semibold tabular-nums" style={{ color: deficitTone(totalActual, goalTotal) }}>
                        {totalActual > 0 ? "+" : ""}{Math.round(totalActual)}
                      </Text>
                    </View>
                  ) : (
                    <Text variant="micro" className="pt-1.5 text-text-muted">
                      Weekly total shows after {data?.engagement?.weekFloorDays ?? 3} full days.
                    </Text>
                  )}
                  {(() => {
                    const e = days.find((d) => d.source === "extrapolated" || d.source === "partial");
                    return e ? (
                      <Text variant="micro" className="pt-1 text-text-muted" testID="trend-estimate-note">
                        ~ estimated from the scale between {shortMD(e.intervalStart)} and {shortMD(e.intervalEnd)}
                      </Text>
                    ) : null;
                  })()}
                </Card>
              );
            })() : (
              <Card><Text variant="body" className="text-text-secondary">No trend data yet.</Text></Card>
            )}
          </>
        )}
      </View>

      {/* Log-meal modal — preset picker, prefilled to the tapped slot */}
      <Modal visible={logOpen} onClose={closeLog} title={editMeal ? `Edit ${slotLabel(slot)}` : `Log ${slotLabel(slot)}`}>
        <UndoBar undo={undo} inline />
        <PillGroup className="mb-3">
          {slots.map((s) => (
            <Pill key={s} label={slotLabel(s)} active={slot === s} onPress={() => setSlot(s)} />
          ))}
        </PillGroup>
        <View className="mb-3 flex-row gap-1.5">
          <Button label="Presets" variant={logMode === "preset" ? "secondary" : "ghost"} size="sm" onPress={() => setMode("preset")} />
          <Button label="Quick add" variant={logMode === "quick" ? "secondary" : "ghost"} size="sm" onPress={() => setMode("quick")} />
          <Button label={editMeal ? "Editing" : "Compose"} variant={logMode === "compose" ? "secondary" : "ghost"} size="sm" onPress={() => setMode("compose")} />
        </View>

        {/* Live "day after this meal" preview — remaining kcal + macro bars folded
            with the in-progress preset/compose meal, so the impact is visible
            before logging. */}
        {previewActive && previewTotals ? (
          <View className="mb-3 gap-2 rounded-lg border p-3" style={{ borderColor: "#2a5560", backgroundColor: "#0f1e24" }}>
            <View className="flex-row items-center justify-between">
              <Text variant="eyebrow" style={{ color: "#77c8d1" }}>Day after this meal</Text>
              {plan ? (
                <Text variant="caption" className="tabular-nums text-text-secondary">
                  {Math.round((remaining?.calories ?? 0) - previewTotals.calories).toLocaleString()} kcal left
                </Text>
              ) : (
                <Text variant="caption" className="tabular-nums text-text-secondary">+{Math.round(previewTotals.calories).toLocaleString()} kcal</Text>
              )}
            </View>
            <View className="gap-2.5">{renderDayStrip(previewTotals)}</View>
          </View>
        ) : null}

        {logMode === "compose" ? (
          <ComposeMealView
            ingredients={ingredients}
            date={DATE}
            slot={slot}
            slotBudget={data?.slotBudgets?.[slot]?.calories ?? 0}
            initialGrams={editMeal?.grams ?? presetSeed ?? undefined}
            editMealId={editMeal?.id ?? null}
            onTotalsChange={setComposePreview}
            onUndoable={offerUndo}
            onLogged={() => { closeLog(); refetch(); doRebalance(slot); }}
            onIngredientAdded={() => reloadPresets()}
          />
        ) : logMode === "quick" ? (
          <View className="gap-2 rounded-lg border border-border-subtle p-3">
            <TextInput
              placeholder="Name (e.g. Restaurant burger)"
              placeholderTextColor="#5a7a8a"
              value={qName}
              onChangeText={setQName}
              className="rounded-md border border-border-subtle px-3 py-2 text-text"
            />
            <View className="flex-row gap-2">
              <TextInput placeholder="kcal" placeholderTextColor="#5a7a8a" keyboardType="numeric" value={qCal} onChangeText={setQCal} className="flex-1 rounded-md border border-border-subtle px-2 py-2 text-text tabular-nums" />
              <TextInput placeholder="P" placeholderTextColor="#5a7a8a" keyboardType="numeric" value={qP} onChangeText={setQP} className="flex-1 rounded-md border border-border-subtle px-2 py-2 text-text tabular-nums" />
              <TextInput placeholder="C" placeholderTextColor="#5a7a8a" keyboardType="numeric" value={qC} onChangeText={setQC} className="flex-1 rounded-md border border-border-subtle px-2 py-2 text-text tabular-nums" />
              <TextInput placeholder="F" placeholderTextColor="#5a7a8a" keyboardType="numeric" value={qF} onChangeText={setQF} className="flex-1 rounded-md border border-border-subtle px-2 py-2 text-text tabular-nums" />
            </View>
            <View className="flex-row justify-end gap-2">
              <Button label="Cancel" variant="ghost" size="sm" onPress={() => setMode("preset")} />
              <Button label={qBusy ? "…" : "Add"} variant="primary" size="sm" disabled={qBusy || !qCal} onPress={onQuickAdd} />
            </View>
          </View>
        ) : selectedPreset ? (
          <PresetPanel
            preset={selectedPreset}
            ingredients={ingredients}
            multiplier={presetMult}
            linked={presetLinked}
            onMultiplier={setPresetMult}
            onToggleLinked={() => setPresetLinked((v) => !v)}
            onCancel={() => { setSelectedPreset(null); setPresetMult(1); }}
            onCustomize={onCustomizePreset}
            onLog={onLogSelectedPreset}
            logging={busyId != null}
          />
        ) : (
          <ScrollView className="max-h-80">
            {(recentMeals[slot] ?? []).length ? (
              <View className="mb-3">
                <RecentMeals meals={recentMeals[slot] ?? []} date={DATE} slot={slot} limit={5} onLogged={(id, name) => { const s = slot; offerRemove(name, id); closeLog(); refetch(); void doRebalance(s); }} />
              </View>
            ) : null}
            {pickerPresets.map((p) => (
              <Pressable
                key={p.id}
                onPress={() => { setSelectedPreset(p); setPresetMult(1); setPresetLinked(true); }}
                className="flex-row items-center gap-2 border-b border-border-subtle py-2.5"
              >
                <View className="flex-1">
                  <Text variant="body" className="text-text" numberOfLines={1}>{p.name}</Text>
                  <Text variant="micro" className="tabular-nums">
                    {p.meal_slot ? slotLabel(p.meal_slot) + " · " : ""}{Math.round(p.total_calories)} kcal · P{Math.round(p.total_protein)} C{Math.round(p.total_carbs)} F{Math.round(p.total_fat)}
                  </Text>
                </View>
                <Text variant="body" className="text-text-muted">›</Text>
              </Pressable>
            ))}
          </ScrollView>
        )}
        {!(logMode === "preset" && selectedPreset) ? (
          <View className="mt-4 flex-row justify-end">
            <Button label={logMode === "compose" ? "Cancel" : "Done"} variant={logMode === "compose" ? "ghost" : "primary"} onPress={closeLog} />
          </View>
        ) : null}
      </Modal>

      {/* Logged-meal detail — tap a meal to see macros + ingredients, edit or delete */}
      <MealDetailModal
        meal={detailMeal}
        name={detailMeal ? mealName(detailMeal, presets) : ""}
        slotLabel={slotLabel}
        deleting={delId != null}
        onClose={() => setDetailMeal(null)}
        onDelete={onDetailDelete}
        onEdit={detailMeal ? () => onEditMeal(detailMeal) : undefined}
      />

      {/* Log-drink modal */}
      <Modal visible={drinkOpen} onClose={() => setDrinkOpen(false)} title="Log a drink">
        <UndoBar undo={undo} inline />
        {loggedDrinks.length ? (
          <View className="mb-3 gap-1">
            <Text variant="eyebrow" className="text-text-muted">Logged today</Text>
            {loggedDrinks.map((d) => (
              <View key={d.id} className="flex-row items-center gap-2 border-b border-border-subtle py-1.5">
                <View className="flex-1">
                  <Text variant="caption" className="text-text" numberOfLines={1}>
                    {d.quantity > 1 ? `${d.quantity}× ` : ""}{d.name}
                  </Text>
                  <Text variant="micro" className="text-text-muted tabular-nums">
                    {Math.round(d.calories)} kcal{d.fat_oxidation_pause_hours ? ` · fat-ox paused ${d.fat_oxidation_pause_hours}h` : ""}
                  </Text>
                </View>
                <Button label={delDrinkId === d.id ? "…" : "✕"} variant="ghost" size="sm" disabled={delDrinkId != null} onPress={() => onDeleteDrink(d.id)} />
              </View>
            ))}
          </View>
        ) : null}
        <Text variant="caption" className="mb-2 text-text-secondary">One default serving is logged per tap.</Text>
        <ScrollView className="max-h-80">
          {drinks.map((d) => (
            <View key={d.key} className="flex-row items-center gap-2 border-b border-border-subtle py-2.5">
              <View className="flex-1">
                <Text variant="body" className="text-text" numberOfLines={1}>{d.name}</Text>
                <Text variant="micro" className="tabular-nums">
                  {Math.round((d.calories_per_100ml * d.default_ml) / 100)} kcal · {d.alcohol_pct}% · {d.default_ml}ml
                </Text>
              </View>
              <Button label={drinkBusy === d.key ? "…" : "Log"} variant="secondary" size="sm" disabled={drinkBusy != null} onPress={() => onLogDrink(d.key)} />
            </View>
          ))}
        </ScrollView>
        <View className="mt-4 flex-row justify-end">
          <Button label="Done" variant="primary" onPress={() => setDrinkOpen(false)} />
        </View>
      </Modal>

      {/* Close-day confirm */}
      <Modal visible={closeOpen} onClose={() => setCloseOpen(false)} title="Close this day?">
        <Text variant="body" className="text-text-secondary">Finalizing locks in today&apos;s totals and updates your trend. You can reopen it later.</Text>
        <View className="mt-4 flex-row justify-end gap-2">
          <Button label="Cancel" variant="ghost" onPress={() => setCloseOpen(false)} />
          <Button label={closing ? "Closing…" : "Close day"} variant="primary" disabled={closing} onPress={onCloseDay} />
        </View>
      </Modal>
    </ScrollView>
    {/* A dialog covers the screen, so the log and drink dialogs show the same buttons themselves. */}
    {logOpen || drinkOpen ? null : <UndoBar undo={undo} />}
    {tour === "1" && plan ? <NutritionTour scroll={scrollRef} targets={tourTargets} onDone={() => router.setParams({ tour: undefined })} /> : null}
    </View>
  );
}

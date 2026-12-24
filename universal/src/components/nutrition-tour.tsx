import { useEffect, useRef, useState, type ComponentRef, type RefObject } from "react";
import { Pressable, View, type ScrollView } from "react-native";
import { Text, Button } from "soma-style";
import { tourBoxPosition, tourMove, type TourMove, type TourRect, type TourStep } from "macro-engine-core";

export type TourTarget = "capture" | "day-total" | "meals" | "close-day";

const STEPS: (TourStep & { target: TourTarget | "none" })[] = [
  { target: "capture", placement: "below", title: "Say what you ate", body: "Type it, speak it or take a photo of it, and it becomes a meal." },
  { target: "day-total", placement: "below", title: "What is left for the day", body: "The large number is how much you can still eat. It follows what you burn, so a walk or a workout raises it." },
  { target: "meals", placement: "above", title: "Log a meal", body: "Press Log to choose foods or a saved meal. Meals you ate before in that slot are listed, and one tap logs them again. After each change you have a few seconds to undo it." },
  { target: "close-day", placement: "above", title: "Close the day", body: "Do it after your last meal. Skip the slots you did not eat in first, because only fully logged days count in your weekly numbers." },
  { target: "none", placement: "below", title: "Goals and reminders", body: "Your goal, your body numbers and the reminders are under More, in Nutrition settings. This tour is there too." },
];

const BOX_WIDTH = 340;
const measured = (v: ComponentRef<typeof View>) => new Promise<TourRect>((done) => v.measureInWindow((left, top, width, height) => done({ left, top, width, height })));

const settle = () => new Promise((r) => setTimeout(r, 120));

/** The guided tour of the nutrition screen (#1376). It lies over the screen, scrolls each target into view and points at it. */
export function NutritionTour({ scroll, targets, onDone }: {
  scroll: RefObject<ComponentRef<typeof ScrollView> | null>;
  targets: RefObject<Partial<Record<TourTarget, ComponentRef<typeof View> | null>>>;
  onDone: () => void;
}) {
  const [index, setIndex] = useState(0);
  const [boxHeight, setBoxHeight] = useState(0);
  const [at, setAt] = useState<{ step: number; target: TourRect | null; width: number; height: number } | null>(null);
  const cover = useRef<ComponentRef<typeof View>>(null);
  const offset = useRef(0);
  const started = useRef(false);
  const step = STEPS[index];

  useEffect(() => {
    let alive = true;
    void (async () => {
      const el = step.target === "none" ? null : targets.current[step.target];
      if (!cover.current) return;
      const screen = await measured(cover.current);
      let target: TourRect | null = null;
      if (el) {
        // The screen may have been left scrolled, so the first step starts from the top.
        if (index === 0 && !started.current) { started.current = true; scroll.current?.scrollTo({ y: 0, animated: false }); await settle(); }
        const before = await measured(el);
        // Put the target a third of the way down, then read where it is, since the ends of the page limit the scroll.
        scroll.current?.scrollTo({ y: Math.max(0, offset.current + before.top - screen.top - screen.height / 3), animated: false });
        await settle();
        const after = await measured(el);
        offset.current += before.top - after.top;
        target = { ...after, top: after.top - screen.top, left: after.left - screen.left };
      }
      if (alive) setAt({ step: index, target, width: screen.width, height: screen.height });
    })();
    return () => { alive = false; };
  }, [index, step.target, scroll, targets]);

  const move = (m: TourMove) => {
    const to = tourMove(index, STEPS.length, m);
    if (to.done) onDone();
    else setIndex(to.index);
  };

  const ready = at?.step === index && boxHeight > 0;
  const box = ready ? tourBoxPosition(at.target, at, { width: BOX_WIDTH, height: boxHeight }, step.placement) : null;
  const t = ready ? at.target : null;
  const shade = "absolute bg-black/70";
  return (
    <View ref={cover} className="absolute inset-0" testID="tour" accessibilityViewIsModal>
      {/* Four panels around the target rather than one with a hole, which a phone cannot draw. They also take the taps. */}
      {t && at ? (
        <>
          <View className={shade} style={{ top: 0, left: 0, right: 0, height: Math.max(0, t.top - 6) }} />
          <View className={shade} style={{ top: t.top + t.height + 6, left: 0, right: 0, bottom: 0 }} />
          <View className={shade} style={{ top: t.top - 6, height: t.height + 12, left: 0, width: Math.max(0, t.left - 6) }} />
          <View className={shade} style={{ top: t.top - 6, height: t.height + 12, left: t.left + t.width + 6, right: 0 }} />
          <Pressable accessible={false} className="absolute rounded-xl border-2 border-teal" style={{ top: t.top - 6, left: t.left - 6, width: t.width + 12, height: t.height + 12 }} />
        </>
      ) : <View className={`${shade} inset-0`} />}
      <View
        testID="tour-box"
        onLayout={(e) => setBoxHeight(e.nativeEvent.layout.height)}
        className="absolute gap-2 rounded-xl border border-border-glow bg-surface-elevated p-4"
        style={box ? { top: box.top, left: box.left, width: box.width } : { width: BOX_WIDTH, opacity: 0 }}
      >
        <Text variant="micro">{index + 1} of {STEPS.length}</Text>
        <Text variant="title">{step.title}</Text>
        <Text variant="caption" className="text-text-secondary">{step.body}</Text>
        <View className="flex-row items-center gap-2 pt-1">
          <Button testID="tour-skip" label="Skip" variant="ghost" size="sm" onPress={() => move("skip")} />
          <View className="flex-1" />
          {index > 0 ? <Button testID="tour-back" label="Back" variant="secondary" size="sm" onPress={() => move("back")} /> : null}
          <Button testID="tour-next" label={index === STEPS.length - 1 ? "Done" : "Next"} variant="primary" size="sm" onPress={() => move("next")} />
        </View>
      </View>
    </View>
  );
}

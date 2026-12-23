"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { tourBoxPosition, tourMove, type TourMove, type TourRect, type TourStep } from "macro-engine-core";
import { Button } from "@/components/ui/button";

const STEPS: TourStep[] = [
  { target: "capture", placement: "below", title: "Say what you ate", body: "Type it, speak it or take a photo of it, and it becomes a meal." },
  { target: "day-total", placement: "below", title: "What is left for the day", body: "The large number is how much you can still eat. It follows what you burn, so a walk or a workout raises it." },
  { target: "meals", placement: "above", title: "Log a meal", body: "Open a slot to choose foods or a saved meal. Meals you ate before in that slot are listed under it, and one tap logs them again. After each change you have a few seconds to undo it." },
  { target: "close-day", placement: "above", title: "Close the day", body: "Do it after your last meal. If a slot is empty you are asked whether you skipped it, because only fully logged days count in your weekly numbers." },
  { target: "settings", placement: "below", title: "Goals and reminders", body: "Your goal, your body numbers and the reminders are here. This tour is here too." },
];

const BOX_WIDTH = 340;

/** The guided tour of the nutrition page (#1376), at `/nutrition?tour=1`. macro-engine-core places the box and moves between the steps. */
export function NutritionTour() {
  const router = useRouter();
  const [index, setIndex] = useState(0);
  const [target, setTarget] = useState<TourRect | null>(null);
  const [view, setView] = useState<{ width: number; height: number; box: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const step = STEPS[index];

  // The page still loads parts of itself under the tour, so the target is measured again on every change of size or scroll.
  useEffect(() => {
    const el = document.querySelector(`[data-tour="${step.target}"]`);
    el?.scrollIntoView({ block: "center", behavior: "instant" });
    const measure = () => {
      const r = el?.getBoundingClientRect();
      setTarget(r ? { top: r.top, left: r.left, width: r.width, height: r.height } : null);
      setView({ width: window.innerWidth, height: window.innerHeight, box: box.current?.offsetHeight ?? 0 });
    };
    const frame = requestAnimationFrame(measure);
    const sizes = new ResizeObserver(measure);
    sizes.observe(document.body);
    if (box.current) sizes.observe(box.current);
    window.addEventListener("scroll", measure, { passive: true, capture: true });
    window.addEventListener("resize", measure);
    return () => {
      cancelAnimationFrame(frame);
      sizes.disconnect();
      window.removeEventListener("scroll", measure, { capture: true });
      window.removeEventListener("resize", measure);
    };
  }, [step.target]);

  useLayoutEffect(() => { box.current?.querySelector<HTMLElement>("[data-testid='tour-next']")?.focus({ preventScroll: true }); }, [index]);

  const move = (m: TourMove) => {
    const to = tourMove(index, STEPS.length, m);
    if (to.done) router.replace("/nutrition", { scroll: false });
    else setIndex(to.index);
  };

  const at = view && tourBoxPosition(target, view, { width: BOX_WIDTH, height: view.box }, step.placement);
  return (
    <div className="fixed inset-0 z-[100]" role="dialog" aria-modal="true" aria-labelledby="tour-title" onKeyDown={(e) => { if (e.key === "Escape") move("skip"); }} data-testid="tour">
      {target ? (
        <div
          className="pointer-events-none absolute rounded-xl border-2 border-primary"
          style={{ top: target.top - 6, left: target.left - 6, width: target.width + 12, height: target.height + 12, boxShadow: "0 0 0 9999px rgba(0,0,0,0.65)" }}
        />
      ) : (
        <div className="absolute inset-0 bg-black/65" />
      )}
      <div
        ref={box}
        data-testid="tour-box"
        className="absolute space-y-2 rounded-xl border border-border bg-card p-4 shadow-2xl"
        style={at ? { top: at.top, left: at.left, width: at.width } : { width: BOX_WIDTH, visibility: "hidden" }}
      >
        <p className="text-xs text-muted-foreground">{index + 1} of {STEPS.length}</p>
        <h2 id="tour-title" className="text-sm font-medium">{step.title}</h2>
        <p className="text-sm text-muted-foreground">{step.body}</p>
        <div className="flex items-center gap-2 pt-1">
          <Button size="sm" variant="ghost" onClick={() => move("skip")} data-testid="tour-skip">Skip</Button>
          <span className="flex-1" />
          {index > 0 && <Button size="sm" variant="outline" onClick={() => move("back")} data-testid="tour-back">Back</Button>}
          <Button size="sm" onClick={() => move("next")} data-testid="tour-next">{index === STEPS.length - 1 ? "Done" : "Next"}</Button>
        </div>
      </div>
    </div>
  );
}

// web/components/run-segment-timeline.tsx
"use client";
import { Reorder } from "motion/react";
import { GripVertical, Trash2, Zap } from "lucide-react";
import { toast } from "sonner";
import { Part } from "./stadium/scene";
import { Rows } from "./stadium/track";
import { partWord } from "@/lib/stadium/run";
import SegmentEditor, { Segment, RepeatGroup, SegmentItem } from "./segment-editor";
import { nanoid } from "nanoid";
import { useState, useMemo } from "react";
import { flatItems, makeSegment } from "run-dj/segments";
import { timeStr } from "banister";


export { flatItems };

interface Props {
  items: SegmentItem[];
  onChange: (items: SegmentItem[]) => void;
  focusedIdx: number;
  onFocus: (idx: number) => void;
  onPumpUp: (idx: number) => void;
  onSavePlan?: (name: string) => Promise<void>;
}

export default function RunSegmentTimeline({ items, onChange, focusedIdx, onFocus, onPumpUp, onSavePlan }: Props) {
  const [savingPlan, setSavingPlan] = useState(false);
  const [planNameInput, setPlanNameInput] = useState(false);
  const [planName, setPlanName] = useState("");
  const [saved, setSaved] = useState(false);
  const [savePlanError, setSavePlanError] = useState(false);

  async function handleSavePlan() {
    const name = planName.trim();
    if (!name || !onSavePlan) return;
    setSavingPlan(true);
    setSavePlanError(false);
    try {
      await onSavePlan(name);
      setSavingPlan(false);
      setPlanNameInput(false);
      setPlanName("");
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch {
      setSavingPlan(false);
      setSavePlanError(true);
      toast.error("The plan was not saved, try again");
      setTimeout(() => setSavePlanError(false), 3000);
    }
  }

  // Flat start index for each top-level item
  const flatStarts = useMemo(() => {
    const starts: number[] = [];
    let idx = 0;
    for (const item of items) {
      starts.push(idx);
      idx += item.type === "repeat" ? item.children.length : 1;
    }
    return starts;
  }, [items]);

  function updateSegment(itemIdx: number, newSeg: Segment) {
    const next = [...items];
    next[itemIdx] = newSeg;
    onChange(next);
  }

  function updateGroupChild(itemIdx: number, templateIdx: number, newSeg: Segment) {
    const group = items[itemIdx] as RepeatGroup;
    const newChildren = group.children.map((child, ci) =>
      ci % group.template_size === templateIdx ? { ...newSeg, id: child.id } : child
    );
    const next = [...items];
    next[itemIdx] = { ...group, children: newChildren };
    onChange(next);
  }

  function removeItem(itemIdx: number) {
    const flatIdx = flatStarts[itemIdx];
    onChange(items.filter((_, i) => i !== itemIdx));
    if (focusedIdx >= flatIdx) onFocus(-1);
  }

  function addSegment() {
    onChange([...items, makeSegment({}, nanoid)]);
  }

  const totalMin = Math.round(flatItems(items).reduce((s, seg) => s + seg.duration_s, 0) / 60);

  function part(seg: Segment, flatIdx: number, seconds: number, onSegment: (s: Segment) => void, more?: { onRemove: () => void }) {
    const isFocused = focusedIdx === flatIdx;
    const name = partWord(seg.type);
    return (
      <>
        <div className="flex items-center gap-2">
          {more && <GripVertical className="h-4 w-4 shrink-0 cursor-grab text-muted-foreground active:cursor-grabbing" aria-hidden="true" />}
          <button type="button" className="flex min-h-14 min-w-0 flex-1 cursor-pointer items-center gap-3 text-left" aria-expanded={isFocused} onClick={() => onFocus(isFocused ? -1 : flatIdx)}>
            <Rows bpm={(seg.bpm_min + seg.bpm_max) / 2} />
            <span className="min-w-0 flex-1">
              <span className="st-row-name block">{name}</span>
              <span className="st-small st-soft block">{seg.bpm_min} to {seg.bpm_max} bpm</span>
            </span>
            <span className="tabular-nums">{timeStr(seconds)}</span>
          </button>
          <button type="button" className="st-icon" onClick={() => onPumpUp(flatIdx)} aria-label={`Put a pump-up song into ${name}`} title="Put a pump-up song here">
            <Zap className="h-4 w-4" />
          </button>
          {more && (
            <button type="button" className="st-icon" onClick={more.onRemove} aria-label={`Remove ${name}`} title="Remove">
              <Trash2 className="h-4 w-4" />
            </button>
          )}
        </div>
        {isFocused && <SegmentEditor key={seg.id} segment={seg} onChange={onSegment} />}
      </>
    );
  }

  return (
    <Part title="Parts of the run" side={<span className="st-small st-soft">{totalMin} min</span>}>
      <Reorder.Group axis="y" values={items} onReorder={onChange} className="st-rows">
        {items.map((item, itemIdx) => {
          const flatStart = flatStarts[itemIdx];
          if (item.type !== "repeat") {
            const seg = item as Segment;
            return (
              <Reorder.Item key={seg.id} value={seg} as="div" layout="position">
                {part(seg, flatStart, seg.duration_s, s => updateSegment(itemIdx, s), { onRemove: () => removeItem(itemIdx) })}
              </Reorder.Item>
            );
          }
          const group = item as RepeatGroup;
          const totalGroupTime = group.children.reduce((s, c) => s + c.duration_s, 0);
          return (
            <Reorder.Item key={group.id} value={group} as="div" layout="position" className="pb-2">
              <div className="flex min-h-12 cursor-grab select-none items-center gap-2 active:cursor-grabbing">
                <GripVertical className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="st-row-name flex-1">{group.repeat_count} times</span>
                <span className="tabular-nums">{timeStr(totalGroupTime)}</span>
                <button type="button" className="st-icon" onClick={() => removeItem(itemIdx)} aria-label="Remove the repeats" title="Remove">
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
              <div className="ml-2 border-l-2 pl-4">
                {group.children.slice(0, group.template_size).map((seg, templateIdx) => (
                  <div key={seg.id}>{part(seg, flatStart + templateIdx, seg.duration_s * group.repeat_count, s => updateGroupChild(itemIdx, templateIdx, s))}</div>
                ))}
              </div>
            </Reorder.Item>
          );
        })}
      </Reorder.Group>

      <div className="mt-4 flex flex-wrap items-center gap-2.5">
        <button type="button" className="st-quiet st-low" onClick={addSegment}>Add a part</button>
        {onSavePlan && !planNameInput && (
          <button type="button" className="st-quiet st-low" onClick={() => setPlanNameInput(true)}>
            {saved ? "Saved" : savePlanError ? "Not saved" : "Save plan"}
          </button>
        )}
      </div>
      {planNameInput && (
        <div className="mt-3 flex flex-wrap items-center gap-2.5">
          <input
            autoFocus
            value={planName}
            onChange={e => setPlanName(e.target.value)}
            onKeyDown={e => { if (e.key === "Enter") handleSavePlan(); if (e.key === "Escape") { setPlanNameInput(false); setPlanName(""); } }}
            placeholder="Name of the plan"
            aria-label="Name of the plan"
            className="st-field flex-[1_1_12rem]"
          />
          <button type="button" className="st-btn st-low" disabled={!planName.trim() || savingPlan} onClick={handleSavePlan}>
            {savingPlan ? "Saving…" : "Save"}
          </button>
          <button type="button" className="st-quiet st-low" onClick={() => { setPlanNameInput(false); setPlanName(""); }}>
            Cancel
          </button>
        </div>
      )}
    </Part>
  );
}

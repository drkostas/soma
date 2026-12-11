import { useEffect, useState } from "react";
import { View } from "react-native";
import { Text, Card } from "soma-style";
import { getTaper } from "../lib/api";
import { TAPER_PHASE, carbText, proteinText, taperNote, whenText, type Taper } from "../lib/taper";
import { CardRow } from "./card-row";

/**
 * Race-taper guidance (#1344), the app's side of the web card (#1290). Shown only in the two weeks
 * before the current plan's race and the week after it. The numbers are guidance and the day's
 * targets stay as they are, which the card says in words.
 */
export function TaperCard({ date }: { date: string }) {
  const [taper, setTaper] = useState<Taper | null>(null);

  useEffect(() => {
    let alive = true;
    void getTaper(date).then((t) => { if (alive) setTaper(t); });
    return () => { alive = false; };
  }, [date]);

  if (!taper) return null;
  const p = TAPER_PHASE[taper.phase];
  return (
    <Card className="gap-2" testID="taper-card">
      <View className="flex-row items-baseline justify-between gap-3">
        <Text variant="eyebrow">{p.name}</Text>
        <Text variant="micro" className="flex-1 text-right" testID="taper-when">{whenText(taper)}</Text>
      </View>
      <Text variant="caption" className="text-text">{p.what}</Text>
      <View className="gap-0.5">
        <CardRow label="Carbs" value={carbText(taper)} testID="taper-carbs" />
        <CardRow label="Protein, at least" value={proteinText(taper)} testID="taper-protein" />
      </View>
      <Text variant="micro">{taperNote(taper)}</Text>
    </Card>
  );
}

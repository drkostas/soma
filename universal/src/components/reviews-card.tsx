import { useEffect, useState, type ReactNode } from "react";
import { View } from "react-native";
import { Text, Card, Pill, PillGroup } from "soma-style";
import { getMilestones, getWeekReview, getWindowReview, getYearReview } from "../lib/api";
import {
  FULLY_LOGGED_NOTE, MONTHS_LEAD, WEEK_EMPTY, WINDOWS, milestoneWhen, monthInitial, monthShare, monthText, streakText,
  weekStats, weekTitle, windowEmpty, windowStats, yearEmpty, yearStats, yearTitle,
  type Milestones, type Stat, type WeekReview, type WindowDays, type WindowReview, type YearReview,
} from "../lib/reviews";
import { CardError, CardRow } from "./card-row";

function Section({ title, first, children, testID }: { title: string; first?: boolean; children: ReactNode; testID: string }) {
  return (
    <View className={`gap-1.5 ${first ? "" : "border-t border-border pt-3"}`} testID={testID}>
      <Text variant="eyebrow">{title}</Text>
      {children}
    </View>
  );
}

function Stats({ rows }: { rows: Stat[] }) {
  return <View className="gap-0.5">{rows.map((r) => <CardRow key={r.label} label={r.label} value={r.value} />)}</View>;
}

function WeekSection({ w }: { w: WeekReview }) {
  const rows = weekStats(w);
  return (
    <Section title={weekTitle(w)} first testID="review-week">
      {rows === null ? (
        <Text variant="micro">{WEEK_EMPTY}</Text>
      ) : (
        <>
          <View className="flex-row items-center gap-3">
            <Text variant="headline" className="tabular-nums" testID="review-grade">{w.grade}</Text>
            <Text variant="micro" className="flex-1">{w.takeaway}</Text>
          </View>
          <Stats rows={rows} />
        </>
      )}
    </Section>
  );
}

function WindowSection({ w, days, onPick }: { w: WindowReview | null; days: WindowDays; onPick: (d: WindowDays) => void }) {
  const rows = w ? windowStats(w) : null;
  return (
    <Section title="Over several weeks" testID="review-window">
      <PillGroup className="gap-1">
        {WINDOWS.map((d) => (
          <Pill key={d} label={`${d} days`} active={d === days} onPress={() => onPick(d)} testID={`review-window-${d}`} />
        ))}
      </PillGroup>
      {w === null ? null : rows === null ? <Text variant="micro">{windowEmpty(w)}</Text> : <Stats rows={rows} />}
    </Section>
  );
}

function MilestoneSection({ m }: { m: Milestones }) {
  return (
    <Section title="Streak and milestones" testID="review-milestones">
      <CardRow label="Days in a row that met their deficit" value={streakText(m)} testID="review-streak" />
      <View className="flex-row flex-wrap gap-1.5 pt-1">
        {m.milestones.map((x) => (
          <View
            key={x.id}
            accessible
            accessibilityLabel={`${x.label}, ${milestoneWhen(x)}`}
            className={`rounded-full border px-2 py-0.5 ${x.achieved ? "border-teal bg-teal-bg" : "border-dashed border-border"}`}
            testID={`milestone-${x.id}`}
          >
            <Text variant="micro" className={x.achieved ? "text-text" : "text-text-muted"}>{`${x.achieved ? "✓ " : ""}${x.label}`}</Text>
          </View>
        ))}
      </View>
    </Section>
  );
}

function YearSection({ y }: { y: YearReview }) {
  const rows = yearStats(y);
  return (
    <Section title={yearTitle(y)} testID="review-year">
      {rows === null ? (
        <Text variant="micro">{yearEmpty(y)}</Text>
      ) : (
        <>
          <Stats rows={rows} />
          <View className="gap-1 pt-1">
            <Text variant="micro">{MONTHS_LEAD}</Text>
            <View className="flex-row gap-0.5" testID="review-year-months">
              {y.months.map((mo) => (
                <View key={mo.month} className="flex-1 items-center gap-0.5" accessible accessibilityLabel={monthText(mo)}>
                  <View className="h-10 w-full justify-end overflow-hidden rounded-sm bg-surface-elevated">
                    <View className="w-full rounded-t bg-teal" style={{ height: `${Math.round(monthShare(mo) * 100)}%` }} />
                  </View>
                  <Text variant="micro">{monthInitial(mo)}</Text>
                </View>
              ))}
            </View>
          </View>
        </>
      )}
    </Section>
  );
}

/**
 * How it went (#1344), the app's side of the web card (#1292): the last 7 days' grade, the last 30,
 * 60 or 90 days, the deficit streak with the milestones, and the year so far. Every figure counts
 * only the days a person logged, so a period with nothing logged says so rather than showing zeros.
 */
export function ReviewsCard() {
  const [week, setWeek] = useState<WeekReview | null>(null);
  const [win, setWin] = useState<WindowReview | null>(null);
  const [days, setDays] = useState<WindowDays>(30);
  const [miles, setMiles] = useState<Milestones | null>(null);
  const [year, setYear] = useState<YearReview | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void Promise.all([getWeekReview(), getMilestones(), getYearReview()]).then(([w, m, y]) => {
      if (!alive) return;
      setWeek(w.ok ? w.data : null);
      setMiles(m.ok ? m.data : null);
      setYear(y.ok ? y.data : null);
      const failed = [w, m, y].find((x) => !x.ok);
      if (failed && !failed.ok) setError(failed.error);
    });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    let alive = true;
    void getWindowReview(days).then((r) => {
      if (!alive) return;
      setWin(r.ok ? r.data : null);
      if (!r.ok) setError(r.error);
    });
    return () => { alive = false; };
  }, [days]);

  if (!week && !miles && !year && !error) return null;
  return (
    <Card className="gap-3" testID="reviews-card">
      <View className="gap-0.5">
        <Text variant="eyebrow">How it went</Text>
        <Text variant="micro">{FULLY_LOGGED_NOTE}</Text>
      </View>
      <CardError text={error} />
      {week ? <WeekSection w={week} /> : null}
      <WindowSection w={win} days={days} onPick={setDays} />
      {miles ? <MilestoneSection m={miles} /> : null}
      {year ? <YearSection y={year} /> : null}
    </Card>
  );
}

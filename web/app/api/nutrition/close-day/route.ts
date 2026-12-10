import { NextRequest, NextResponse } from "next/server";
import { computeDeficitFromGoal } from "macro-engine-core";
import { keepPlausible } from "@/lib/weigh-ins";
import { getDb } from "@/lib/db";
import { closeDay } from "@/lib/close-day";


export async function POST(req: NextRequest) {
  const sql = getDb();
  const { date } = (await req.json()) as { date: string };

  if (!date) {
    return NextResponse.json({ error: "date is required" }, { status: 400 });
  }

  // Idempotency: don't re-close an already closed day
  const existing = await sql`SELECT status FROM nutrition_day WHERE date = ${date}`;
  if (existing[0]?.status === "closed") {
    return NextResponse.json({ status: "already_closed", message: "Day is already closed" });
  }
  if (!existing[0]) {
    return NextResponse.json({ error: `No nutrition day for ${date}` }, { status: 404 });
  }

  // What was eaten, and the target and burn worked out again from what the day held, the same
  // way the sync pipeline closes a past day (lib/close-day).
  const closed = await closeDay(sql, date, "user");
  if (!closed) {
    return NextResponse.json({ status: "already_closed", message: "Day is already closed" });
  }
  const actual = closed.eaten;

  // --- Task 9: Recompute deficit from BF% goal when a weigh-in exists ---
  // ⛔ BOTH of these used to be computed in SQL, which is why the typo filter could not reach them.
  // The day's own weigh-in came straight off `WHERE date = ...`, and the seven-day average was an
  // `AVG()`. A weigh-in has to be judged against its neighbours, so read the surrounding fortnight
  // once, filter it, and derive both from what survives. The deficit is recomputed from this, so a
  // typo here would have moved his calorie target on the day he closed.
  const windowRows = (await sql`
    SELECT date::text AS date, weight_grams / 1000.0 AS weight_kg
    FROM weight_log
    WHERE coalesce(upper(source_type), '') <> 'USER_SETTING' AND weight_grams IS NOT NULL AND weight_grams > 0
      AND date >= ${date}::date - interval '14 days'
      AND date <= ${date}::date + interval '14 days'
    ORDER BY date
  `) as unknown as { date: string; weight_kg: number }[];
  const plausible = keepPlausible(
    windowRows.map((r) => ({ date: r.date, weightKg: Number(r.weight_kg) })),
    "close-day",
  );

  const onTheDay = plausible.find((w) => w.date === date);
  if (onTheDay) {
    const newWeightKg = onTheDay.weightKg;

    // The seven-day average, over the surviving weigh-ins only.
    const weekStart = new Date(Date.parse(`${date}T00:00:00Z`) - 7 * 86_400_000).toISOString().slice(0, 10);
    const week = plausible.filter((w) => w.date >= weekStart && w.date <= date);
    const avg7d = week.length
      ? week.reduce((a, w) => a + w.weightKg, 0) / week.length
      : newWeightKg;
    await sql`
      INSERT INTO analytics_weight_trend (date, weight_kg, avg_7d)
      VALUES (${date}, ${newWeightKg}, ${avg7d})
      ON CONFLICT (date) DO UPDATE SET
        weight_kg = EXCLUDED.weight_kg,
        avg_7d = EXCLUDED.avg_7d
    `;

    // Recompute deficit from BF% goal
    const profile = await sql`
      SELECT estimated_bf_pct, target_bf_pct, target_date
      FROM nutrition_profile WHERE id = 1
    `;
    // Without a body-fat reading there is no fat-free mass to hold, so nothing is derived from
    // one: a stand-in percentage would be written back below as if it had been measured.
    if (
      profile.length > 0 &&
      profile[0].estimated_bf_pct != null &&
      profile[0].target_bf_pct != null &&
      profile[0].target_date != null
    ) {
      const currentBf = Number(profile[0].estimated_bf_pct);
      const targetDate =
        profile[0].target_date instanceof Date
          ? profile[0].target_date.toISOString().slice(0, 10)
          : String(profile[0].target_date).slice(0, 10);

      // Constant-FFM model: fat-free mass stays the same
      const ffm = newWeightKg * (1 - currentBf / 100);
      const goal = computeDeficitFromGoal({
        weightKg: newWeightKg,
        currentBfPct: currentBf,
        targetBfPct: Number(profile[0].target_bf_pct),
        targetDate,
        today: date,
      });
      const currentDeficit = Number(profile[0].daily_deficit) || 800;
      const cappedDeficit = Math.min(goal.daily_deficit, currentDeficit);

      // Derive updated BF% from new weight (FFM unchanged)
      const newBfPct = Math.round(((newWeightKg - ffm) / newWeightKg) * 1000) / 10;

      await sql`
        UPDATE nutrition_profile SET
          weight_kg = ${newWeightKg},
          estimated_bf_pct = ${newBfPct},
          daily_deficit = ${Math.round(cappedDeficit)},
          updated_at = NOW()
        WHERE id = 1
      `;
    }
  }

  return NextResponse.json({ status: "closed", actual, reconciled: closed.reconciled });
}

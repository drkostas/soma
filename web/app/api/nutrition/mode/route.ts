import { NextRequest, NextResponse } from "next/server";
import { checkTransition, computeTierRaw, type Mode } from "macro-engine-core";
import { getDb } from "@/lib/db";
import { bodyCompositionOn, type BodyComposition } from "@/lib/body-composition";
import { isMode, modeOptions, modeState, readModes, recordModeChange } from "@/lib/diet-mode";
import { todayForRequest } from "@/lib/request-tz";
import { readRails } from "@/lib/safety-checks";

/**
 * The diet mode: GET what it is, how long it has run and which modes can be chosen now; POST
 * `{ mode }` to switch (#1289). Which modes are open depends on the body-fat tier, from the body
 * composition on the day (lib/body-composition), and a switch the mode engine refuses answers 409
 * with the reason in words.
 */

function tierFrom(body: BodyComposition | null) {
  return body?.bodyFatPct == null ? null : computeTierRaw(body.bodyFatPct);
}

async function describe(sql: ReturnType<typeof getDb>, today: string) {
  const [{ profileMode, log }, body] = await Promise.all([
    readModes(sql),
    bodyCompositionOn(sql, today, "nutrition/mode"),
  ]);
  const tier = tierFrom(body);
  const state = modeState(profileMode, log, today);
  return {
    state,
    tier,
    body,
    options: tier === null ? null : modeOptions(profileMode, tier, body!.bodyFatPct!),
    rails: await readRails(sql, today, {
      weightKg: body?.weightKg ?? null,
      tier,
      mode: profileMode,
      deficitPhaseStart: state.deficitPhaseStart,
    }),
  };
}

export async function GET() {
  const sql = getDb();
  const today = await todayForRequest();
  return NextResponse.json(await describe(sql, today));
}

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as { mode?: unknown } | null;
  if (!isMode(body?.mode)) {
    return NextResponse.json({ error: "Send { mode } with one of the six modes" }, { status: 400 });
  }
  const next: Mode = body.mode;
  const sql = getDb();
  const today = await todayForRequest();
  const now = await describe(sql, today);
  if (now.state.current === next) return NextResponse.json(now);
  if (now.tier === null || now.body?.bodyFatPct == null) {
    return NextResponse.json(
      { error: "No body-fat estimate is set in the nutrition profile, so which modes are open cannot be judged." },
      { status: 409 },
    );
  }
  const t = checkTransition(now.state.current, next, now.tier, now.body.bodyFatPct);
  if (!t.allowed) {
    const option = now.options?.find((o) => o.mode === next);
    return NextResponse.json(
      { error: option?.reasonText ?? "That switch is not allowed", reason: t.reason, requiresBridge: t.requiresBridge },
      { status: 409 },
    );
  }
  await recordModeChange(sql, next, today);
  return NextResponse.json(await describe(sql, today));
}

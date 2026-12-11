import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { todayForRequest } from "@/lib/request-tz";
import { readMilestones } from "@/lib/reviews";

/**
 * The milestones and the deficit streak (#1292): GET each of macro-engine-core's MILESTONES,
 * whether it is reached and the day soma first saw it, with the numbers they are judged on. It
 * writes nothing. The sync records a newly reached one and sends the milestone push
 * (lib/reviews' recordMilestones), so a page view never decides when a notification goes.
 */
export async function GET() {
  return NextResponse.json(await readMilestones(getDb(), await todayForRequest()));
}

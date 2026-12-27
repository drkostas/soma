/**
 * The Strava photo for a bridged Garmin activity: the Hevy-enriched workout card when
 * workout_enrichment links the activity to a Hevy workout, else the generic activity card.
 * Shared by the bridge (main.ts) and the re-finalize entrypoint (refinalize.ts) so both pick
 * the same card — refinalize used to fetch the activity card unconditionally and replaced a
 * strength workout's gym card with a run-style card (soma#804).
 *
 * A miss used to be silent: the 2026-09-07 "Upper" push reached Strava without its photo and
 * the log said only "pushed". Now: three attempts (the card render on Vercel can cold-start
 * past a single fetch), a 60 s timeout each, and the outcome is returned as a note the caller
 * logs and surfaces (NO_PHOTO in the bridge RESULT line).
 *
 * The picture the sync stored in strava_share_asset comes first. This runner cannot reach the
 * host that draws the pictures, and the public site it fell back to was down from 27 Nov 2026,
 * so every activity forwarded in that time reached Strava without its photo. The site is now
 * only the fallback for an activity the sync has not drawn yet.
 */
import { writeFile } from "node:fs/promises";
import type { Db } from "./db";

const SOMA = process.env.SOMA_WEB_URL || process.env.SOMA_BASE_URL || "https://soma.gkos.dev";

export async function shareImageUrl(db: Db, gid: number): Promise<{ url: string; kind: "workout" | "activity" }> {
  const r = await db.query("SELECT hevy_id FROM workout_enrichment WHERE garmin_activity_id=$1 AND EXISTS (SELECT 1 FROM hevy_raw_data h WHERE h.hevy_id = workout_enrichment.hevy_id AND h.endpoint_name = 'workout') ORDER BY processed_at DESC LIMIT 1", [gid]);
  const hevyId = r.rows[0]?.hevy_id as string | undefined;
  return hevyId
    ? { url: `${SOMA}/api/workout/${hevyId}/image`, kind: "workout" }
    : { url: `${SOMA}/api/activity/${gid}/image`, kind: "activity" };
}

/** The stored picture's bytes, or null with the reason the sync could not draw it. */
export async function storedImage(db: Db, gid: number): Promise<{ image: Buffer | null; note: string }> {
  const r = await db.query(
    "SELECT encode(image, 'base64') AS b64, image_note FROM strava_share_asset WHERE garmin_activity_id=$1",
    [gid],
  );
  const row = r.rows[0];
  if (!row) return { image: null, note: "no stored picture yet" };
  if (!row.b64) return { image: null, note: `stored picture missing: ${row.image_note || "no reason recorded"}` };
  return { image: Buffer.from(String(row.b64), "base64"), note: "" };
}

export async function imagePathFor(db: Db, gid: number, prefix = "bridge"): Promise<{ path: string | null; note: string; kind: "workout" | "activity" }> {
  const { url, kind } = await shareImageUrl(db, gid);
  const stored = await storedImage(db, gid);
  if (stored.image && stored.image.length >= 1000) {
    const path = `/tmp/${prefix}_${gid}.png`;
    await writeFile(path, stored.image);
    console.log(`image ok for ${gid}: ${stored.image.length} B from strava_share_asset`);
    return { path, note: "", kind };
  }
  console.log(`no stored picture for ${gid} (${stored.note}), trying ${url}`);
  let note = "";
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const resp = await fetch(url, { signal: AbortSignal.timeout(60_000) });
      if (!resp.ok) { note = `image http ${resp.status}`; }
      else {
        const buf = Buffer.from(await resp.arrayBuffer());
        if (buf.length < 1000) { note = `image too small (${buf.length} B)`; }
        else {
          const path = `/tmp/${prefix}_${gid}.png`;
          await writeFile(path, buf);
          console.log(`image ok for ${gid}: ${buf.length} B from ${url} (attempt ${attempt})`);
          return { path, note: "", kind };
        }
      }
    } catch (e) { note = `image fetch failed: ${(e as Error).message.slice(0, 60)}`; }
    console.log(`image attempt ${attempt} for ${gid}: ${note}`);
    if (attempt < 3) await new Promise((r) => setTimeout(r, 5000 * attempt));
  }
  return { path: null, note, kind };
}

/**
 * Record whether a forwarded activity got its photo. NULL (never recorded) is unknown, which is
 * what every activity forwarded before this column existed holds.
 */
export async function recordPhoto(db: Db, gid: number, ok: boolean, note: string | null): Promise<void> {
  await db.query(
    "UPDATE strava_bridge_uploads SET photo_ok=$2, photo_note=$3, finalized_at=NOW() WHERE garmin_activity_id=$1",
    [gid, ok, ok ? null : note],
  );
}

/** How far back a forwarded activity without its photo is still given one. */
export const PHOTO_HEAL_DAYS = 45;

/**
 * Forwarded activities whose photo is not known to have landed and whose picture the sync has
 * now stored, so the bridge can add it. Unknown (NULL) counts as owed: re-adding a card that is
 * already there costs one edit, and leaving one missing costs the photo.
 */
export async function photosOwed(db: Db): Promise<{ gid: number; stravaId: number }[]> {
  const r = await db.query(
    `SELECT u.garmin_activity_id AS gid, u.strava_activity_id AS sid
       FROM strava_bridge_uploads u
       JOIN strava_share_asset a ON a.garmin_activity_id = u.garmin_activity_id AND a.image IS NOT NULL
      WHERE u.photo_ok IS NOT TRUE AND u.strava_activity_id IS NOT NULL
        AND u.uploaded_at > NOW() - make_interval(days => $1)
      ORDER BY u.uploaded_at
      LIMIT 15`, // one run visits at most this many edit pages, and the rest wait for the next run
    [PHOTO_HEAL_DAYS],
  );
  return r.rows.map((x) => ({ gid: Number(x.gid), stravaId: Number(x.sid) }));
}

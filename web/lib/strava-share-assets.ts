/**
 * Draws the picture (and, for a gym session, the description) that the Strava bridge posts with
 * each activity, and stores them in `strava_share_asset`.
 *
 * The bridge runs on a GitHub-hosted runner. It reaches the database through the gateway but cannot
 * reach the host that draws these pictures, so it used to fetch them from the public site, and
 * every activity it forwarded while that site was down went to Strava without its photo. The sync
 * runs beside the host, so it draws them here and the bridge reads them from the database.
 *
 * Which activities: every activity from the last RECENT_DAYS days, plus every forwarded one whose
 * photo is not known to have landed (so a missing photo can be posted later). An activity whose
 * picture is already stored is skipped, so a run costs nothing once everything is drawn.
 */
import type { QueryFn } from "./db";

export const RECENT_DAYS = 14;
/** How far back a forwarded activity without its photo is still drawn for a later re-post. */
export const MISSING_PHOTO_DAYS = 45;
const MAX_PER_RUN = 30;
/** A real card is tens of kilobytes; anything this small is an error page, not a picture. */
const MIN_IMAGE_BYTES = 1000;

type Fetch = (url: string, init?: { signal?: AbortSignal }) => Promise<Response>;

export interface ShareAssetResult {
  drawn: number;
  failed: number;
  notes: string[];
}

interface Candidate {
  garmin_activity_id: string | number;
  type_key: string | null;
  hevy_id: string | null;
}

/** The activities owed a stored picture. Exported for the test. */
export async function shareAssetCandidates(sql: QueryFn): Promise<Candidate[]> {
  return (await sql`
    WITH wanted AS (
      SELECT activity_id AS gid FROM garmin_activity_raw
       WHERE endpoint_name = 'summary'
         AND (raw_json->>'startTimeLocal')::timestamp > now() - make_interval(days => ${RECENT_DAYS})
      UNION
      SELECT garmin_activity_id FROM strava_bridge_uploads
       WHERE photo_ok IS NOT TRUE
         AND uploaded_at > now() - make_interval(days => ${MISSING_PHOTO_DAYS})
    )
    SELECT w.gid AS garmin_activity_id,
           s.raw_json->'activityType'->>'typeKey' AS type_key,
           (SELECT e.hevy_id FROM workout_enrichment e WHERE e.garmin_activity_id = w.gid
               AND EXISTS (SELECT 1 FROM hevy_raw_data h WHERE h.hevy_id = e.hevy_id AND h.endpoint_name = 'workout')
             ORDER BY e.processed_at DESC LIMIT 1) AS hevy_id
      FROM wanted w
      LEFT JOIN garmin_activity_raw s ON s.activity_id = w.gid AND s.endpoint_name = 'summary'
     WHERE NOT EXISTS (SELECT 1 FROM strava_share_asset a
                        WHERE a.garmin_activity_id = w.gid AND a.image IS NOT NULL)
     ORDER BY w.gid DESC
     LIMIT ${MAX_PER_RUN}
  `) as Candidate[];
}

async function fetchImage(fetchFn: Fetch, url: string): Promise<{ image: Buffer | null; note: string }> {
  try {
    const resp = await fetchFn(url, { signal: AbortSignal.timeout(60_000) });
    if (!resp.ok) return { image: null, note: `image http ${resp.status}` };
    const buf = Buffer.from(await resp.arrayBuffer());
    if (buf.length < MIN_IMAGE_BYTES) return { image: null, note: `image too small (${buf.length} B)` };
    return { image: buf, note: "" };
  } catch (e) {
    return { image: null, note: `image fetch failed: ${(e as Error).message.slice(0, 80)}` };
  }
}

async function fetchDescription(fetchFn: Fetch, url: string): Promise<string | null> {
  try {
    const resp = await fetchFn(url, { signal: AbortSignal.timeout(30_000) });
    if (!resp.ok) return null;
    const body = (await resp.json()) as { description?: unknown };
    return typeof body.description === "string" && body.description.trim() ? body.description : null;
  } catch {
    return null;
  }
}

export async function drawShareAssets(
  sql: QueryFn,
  baseUrl: string,
  fetchFn: Fetch = fetch,
): Promise<ShareAssetResult> {
  const result: ShareAssetResult = { drawn: 0, failed: 0, notes: [] };
  const base = baseUrl.replace(/\/+$/, "");
  for (const c of await shareAssetCandidates(sql)) {
    const gid = String(c.garmin_activity_id);
    const kind = c.hevy_id ? "workout" : "activity";
    const url = c.hevy_id ? `${base}/api/workout/${c.hevy_id}/image` : `${base}/api/activity/${gid}/image`;
    const { image, note } = await fetchImage(fetchFn, url);
    const description =
      c.hevy_id && c.type_key === "strength_training"
        ? await fetchDescription(fetchFn, `${base}/api/workout/${c.hevy_id}/description`)
        : null;
    await sql`
      INSERT INTO strava_share_asset (garmin_activity_id, kind, image, image_note, description, rendered_at)
      VALUES (${gid}, ${kind}, ${image}, ${note || null}, ${description}, now())
      ON CONFLICT (garmin_activity_id) DO UPDATE
        SET kind = EXCLUDED.kind, image = EXCLUDED.image, image_note = EXCLUDED.image_note,
            description = COALESCE(EXCLUDED.description, strava_share_asset.description),
            rendered_at = EXCLUDED.rendered_at
    `;
    if (image) result.drawn++;
    else {
      result.failed++;
      result.notes.push(`${gid}: ${note}`);
    }
  }
  return result;
}

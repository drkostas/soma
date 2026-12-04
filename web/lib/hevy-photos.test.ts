import { describe, it, expect, vi } from "vitest";
import type { GarminClient } from "garmin-auth";
import type { QueryFn } from "./db";
import { photoTarget, putWorkoutPhotos } from "./hevy-photos";

const IMG = "https://d2l9nsnmtah87f.cloudfront.net/workout-images/a.jpg";
const CLIENT = { name: "garmin" } as unknown as GarminClient;
const withPhoto = { title: "Push", media: [{ type: "image", url: IMG }, { type: "video", url: "https://d2l9nsnmtah87f.cloudfront.net/v.mp4" }] };

function fakeDb() {
  const rows: Array<{ hevy_id: string; media_url: string; garmin_activity_id: string }> = [];
  const queries: string[] = [];
  const sql = (async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.join("?");
    queries.push(text.trim().split(/\s+/).slice(0, 3).join(" "));
    if (text.includes("SELECT media_url FROM synced_media")) {
      return rows.filter((r) => r.hevy_id === values[0] && r.garmin_activity_id === values[1]).map((r) => ({ media_url: r.media_url }));
    }
    if (text.includes("INSERT INTO synced_media")) {
      rows.push({ hevy_id: values[0] as string, media_url: values[1] as string, garmin_activity_id: values[2] as string });
    }
    return [];
  }) as unknown as QueryFn;
  return { sql, rows, queries };
}

const jpegFetch = (async () => new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { "content-type": "image/jpeg" } })) as typeof fetch;

describe("photoTarget (#1278)", () => {
  it.each(["uploaded", "merged", "replaced", "described"])("%s with an activity: that activity", (status) => {
    expect(photoTarget({ status, activityId: 42 })).toBe(42);
  });

  it.each(["deferred", "error", "rejected"])("%s: none", (status) => {
    expect(photoTarget({ status, activityId: 42 })).toBeNull();
  });

  it("an outcome without an activity id: none", () => {
    expect(photoTarget({ status: "uploaded", activityId: null })).toBeNull();
  });
});

describe("putWorkoutPhotos", () => {
  it("puts the image on the activity, once, and records it", async () => {
    const db = fakeDb();
    const upload = vi.fn(async (..._a: unknown[]) => {});
    const outcome = { status: "uploaded", activityId: 42 };
    expect(await putWorkoutPhotos(db.sql, CLIENT, { hevyId: "w1", raw: withPhoto }, outcome, { upload, fetchImpl: jpegFetch })).toEqual({
      uploaded: 1,
      skipped: 0,
    });
    expect(upload).toHaveBeenCalledWith(CLIENT, 42, expect.any(Uint8Array), { filename: "photo.jpg", contentType: "image/jpeg" });
    expect(db.rows).toEqual([{ hevy_id: "w1", media_url: IMG, garmin_activity_id: "42" }]);

    // The next run finds it recorded and uploads nothing.
    expect(await putWorkoutPhotos(db.sql, CLIENT, { hevyId: "w1", raw: withPhoto }, outcome, { upload, fetchImpl: jpegFetch })).toEqual({
      uploaded: 0,
      skipped: 0,
    });
    expect(upload).toHaveBeenCalledTimes(1);
  });

  it("a workout without photos never touches the database or Garmin", async () => {
    const db = fakeDb();
    const upload = vi.fn(async (..._a: unknown[]) => {});
    expect(await putWorkoutPhotos(db.sql, CLIENT, { hevyId: "w2", raw: { title: "Legs" } }, { status: "merged", activityId: 7 }, { upload })).toBeNull();
    expect(db.queries).toEqual([]);
    expect(upload).not.toHaveBeenCalled();
  });

  it("an outcome with no activity does nothing", async () => {
    const db = fakeDb();
    expect(await putWorkoutPhotos(db.sql, CLIENT, { hevyId: "w3", raw: withPhoto }, { status: "deferred" })).toBeNull();
    expect(db.queries).toEqual([]);
  });
});

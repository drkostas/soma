import { describe, it, expect } from "vitest";
import { drawShareAssets } from "./strava-share-assets";

type Row = { garmin_activity_id: string; type_key: string | null; hevy_id: string | null };

function fakeSql(candidates: Row[]) {
  const stored: unknown[][] = [];
  const sql = (async (strings: TemplateStringsArray, ...vals: unknown[]) => {
    const q = strings.join("?");
    if (q.includes("WITH wanted")) return candidates;
    if (q.includes("INSERT INTO strava_share_asset")) { stored.push(vals); return []; }
    return [];
  }) as never;
  return { sql, stored };
}

const png = Buffer.alloc(5000, 1);
function fakeFetch(map: Record<string, Response>) {
  const asked: string[] = [];
  const f = async (url: string) => {
    asked.push(url);
    return map[url] ?? new Response("nope", { status: 404 });
  };
  return { f, asked };
}

describe("drawShareAssets", () => {
  it("stores a gym session's workout card and its description, from the given host", async () => {
    const { sql, stored } = fakeSql([{ garmin_activity_id: "11", type_key: "strength_training", hevy_id: "h1" }]);
    const { f, asked } = fakeFetch({
      "http://host/api/workout/h1/image": new Response(png, { status: 200 }),
      "http://host/api/workout/h1/description": Response.json({ description: "Push day" }),
    });
    const r = await drawShareAssets(sql, "http://host/", f as never);
    expect(r).toEqual({ drawn: 1, failed: 0, notes: [] });
    expect(asked).toEqual(["http://host/api/workout/h1/image", "http://host/api/workout/h1/description"]);
    const [gid, kind, image, note, description] = stored[0];
    expect([gid, kind, note, description]).toEqual(["11", "workout", null, "Push day"]);
    expect((image as Buffer).length).toBe(5000);
  });

  it("stores a run's activity card and asks for no description", async () => {
    const { sql, stored } = fakeSql([{ garmin_activity_id: "22", type_key: "running", hevy_id: null }]);
    const { f, asked } = fakeFetch({ "http://host/api/activity/22/image": new Response(png, { status: 200 }) });
    await drawShareAssets(sql, "http://host", f as never);
    expect(asked).toEqual(["http://host/api/activity/22/image"]);
    expect(stored[0].slice(0, 2)).toEqual(["22", "activity"]);
  });

  it("records why a picture is missing, so the next run tries again", async () => {
    const { sql, stored } = fakeSql([{ garmin_activity_id: "33", type_key: "running", hevy_id: null }]);
    const { f } = fakeFetch({ "http://host/api/activity/33/image": new Response("paused", { status: 402 }) });
    const r = await drawShareAssets(sql, "http://host", f as never);
    expect(r).toEqual({ drawn: 0, failed: 1, notes: ["33: image http 402"] });
    expect(stored[0][2]).toBeNull();
    expect(stored[0][3]).toBe("image http 402");
  });

  it("refuses an error page that came back 200, because a card is never that small", async () => {
    const { sql, stored } = fakeSql([{ garmin_activity_id: "44", type_key: "running", hevy_id: null }]);
    const { f } = fakeFetch({ "http://host/api/activity/44/image": new Response("tiny", { status: 200 }) });
    const r = await drawShareAssets(sql, "http://host", f as never);
    expect(r.failed).toBe(1);
    expect(stored[0][3]).toBe("image too small (4 B)");
  });
});

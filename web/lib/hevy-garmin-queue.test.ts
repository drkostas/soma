import { beforeEach, describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { QueryFn } from "./db";
import {
  allowedActions,
  applyQueueAction,
  isSettled,
  parseActivityId,
  queueState,
  SETTLED_STATUSES,
  type QueueRow,
} from "./hevy-garmin-queue";
import { resetSourceVersionColumn } from "./sync-log-version";

const now = new Date("2026-12-04T12:00:00Z");
const ctx = { startDate: null, graceMinutes: 120, now };

function row(over: Partial<QueueRow> = {}): QueueRow {
  return {
    hevy_id: "h-1",
    title: "Push",
    start_time: "2026-12-01T16:00:00Z",
    end_time: "2026-12-01T17:00:00Z",
    workout_date: "2026-12-01",
    enrichment: "enriched",
    garmin_activity_id: null,
    latest: null,
    latest_activity_id: null,
    latest_error: null,
    latest_at: null,
    latest_version: null,
    updated_at: null,
    refusals: 0,
    ...over,
  };
}

describe("the state of one workout", () => {
  it("follows the newest ledger row when it settles the workout", () => {
    expect(queueState(row({ latest: "sent", enrichment: "uploaded" }), ctx)).toBe("on_garmin");
    expect(queueState(row({ latest: "external", enrichment: "uploaded" }), ctx)).toBe("named");
    expect(queueState(row({ latest: "manual" }), ctx)).toBe("marked");
    expect(queueState(row({ latest: "skipped" }), ctx)).toBe("skipped");
    expect(queueState(row({ latest: "rejected" }), ctx)).toBe("stuck");
  });

  it("calls a workout matched by time, with no ledger row, matched", () => {
    expect(queueState(row({ enrichment: "uploaded", garmin_activity_id: "77" }), ctx)).toBe("matched");
  });

  it("calls a refused workout matched once the time match pairs it, since Garmin refuses a duplicate", () => {
    const paired = row({ enrichment: "uploaded", garmin_activity_id: "77", latest: "rejected" });
    expect(queueState(paired, ctx)).toBe("matched");
    expect(allowedActions(queueState(paired, ctx))).toEqual([]);
  });

  it("waits inside the grace period, and queues after it", () => {
    const fresh = row({ end_time: "2026-12-04T11:30:00Z" });
    expect(queueState(fresh, ctx)).toBe("waiting");
    expect(queueState(row(), ctx)).toBe("queued");
  });

  it("keeps a refused workout retrying, and puts a requeued one back in the queue", () => {
    expect(queueState(row({ latest: "retry", refusals: 1 }), ctx)).toBe("retrying");
    expect(queueState(row({ latest: "unsynced" }), ctx)).toBe("queued");
  });

  it("says a waiting workout from before the start date is never uploaded", () => {
    const old = row({ start_time: "2026-11-01T16:00:00Z", end_time: "2026-11-01T17:00:00Z", latest: "retry" });
    expect(queueState(old, { ...ctx, startDate: "2026-11-15" })).toBe("before_start");
    expect(queueState(old, { ...ctx, startDate: "2026-10-15" })).toBe("retrying");
  });

  it("calls a workout edited in Hevy after it was sent edited, compared in whole seconds", () => {
    const sent = { latest: "sent", enrichment: "uploaded", latest_version: "2026-12-01T17:05:00.100Z" };
    expect(queueState(row({ ...sent, updated_at: "2026-12-02T08:00:00Z" }), ctx)).toBe("edited");
    expect(queueState(row({ ...sent, latest: "external", updated_at: "2026-12-02T08:00:00Z" }), ctx)).toBe("edited");
    expect(queueState(row({ ...sent, updated_at: "2026-12-01T17:05:00.900Z" }), ctx)).toBe("on_garmin");
    expect(queueState(row({ ...sent, latest: "external", updated_at: "2026-12-01T17:05:00Z" }), ctx)).toBe("named");
  });

  it("never calls a workout edited when its row recorded no version", () => {
    const old = row({ latest: "sent", enrichment: "uploaded", latest_version: null, updated_at: "2026-12-02T08:00:00Z" });
    expect(queueState(old, ctx)).toBe("on_garmin");
  });

  it("never lets the start date hide a workout already on Garmin", () => {
    const sent = row({ start_time: "2026-01-01T10:00:00Z", latest: "sent", enrichment: "uploaded" });
    expect(queueState(sent, { ...ctx, startDate: "2026-11-15" })).toBe("on_garmin");
  });
});

describe("the actions each state offers", () => {
  it("lets a waiting workout be skipped or marked, never requeued", () => {
    for (const s of ["queued", "waiting", "before_start"] as const) {
      expect(allowedActions(s)).toEqual(["skip", "mark"]);
    }
  });

  it("lets a refused workout be looked for on Garmin", () => {
    expect(allowedActions("retrying")).toEqual(["reconcile", "skip", "mark"]);
  });

  it("puts a stopped workout back, and a marked one only back", () => {
    expect(allowedActions("stuck")).toEqual(["requeue", "reconcile", "skip", "mark"]);
    expect(allowedActions("skipped")).toEqual(["requeue", "mark"]);
    expect(allowedActions("marked")).toEqual(["requeue"]);
  });

  it("offers only a resend into the same activity on a workout soma put on Garmin, so nothing can make a duplicate", () => {
    for (const s of ["on_garmin", "named", "edited"] as const) {
      expect(allowedActions(s)).toEqual(["resend"]);
      expect(allowedActions(s, false)).toEqual([]);
    }
    expect(allowedActions("matched")).toEqual([]);
  });
});

describe("the settled statuses", () => {
  it("are what the two upload queries leave out", () => {
    const src = readFileSync(join(__dirname, "hevy-upload.ts"), "utf8");
    const lists = [...src.matchAll(/\), ''\) NOT IN \(([^)]*)\)/g)].map((m) =>
      m[1].split(",").map((x) => x.trim().replace(/'/g, "")),
    );
    expect(lists).toHaveLength(2);
    for (const l of lists) expect(l).toEqual([...SETTLED_STATUSES]);
  });

  it("leave a refused or requeued workout in the queue", () => {
    expect(isSettled("retry")).toBe(false);
    expect(isSettled("unsynced")).toBe(false);
    expect(isSettled(null)).toBe(false);
    expect(isSettled("skipped")).toBe(true);
  });
});

describe("reading an activity id", () => {
  it("takes the number or the Garmin Connect link", () => {
    expect(parseActivityId("21345678901")).toEqual({ id: "21345678901" });
    expect(parseActivityId(" https://connect.garmin.com/modern/activity/21345678901 ")).toEqual({ id: "21345678901" });
    expect(parseActivityId(21345678901)).toEqual({ id: "21345678901" });
  });

  it("treats nothing as no activity, and refuses anything else", () => {
    expect(parseActivityId("")).toEqual({ id: null });
    expect(parseActivityId(undefined)).toEqual({ id: null });
    expect(parseActivityId("12ab")).toHaveProperty("error");
    expect(parseActivityId("https://example.org/activity/1")).toHaveProperty("error");
  });
});

/** A database that answers by statement, and records what was written. */
function fakeDb(state: { enrichment?: string; pairing?: string | null; latest?: string | null; latestActivity?: string | null; raced?: boolean; versionColumn?: boolean } | null) {
  const writes: Array<{ text: string; values: unknown[] }> = [];
  const sql = (async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.join("?");
    if (text.includes("FROM workout_enrichment we") && text.includes("JOIN hevy_raw_data")) {
      const raw = { start_time: "2026-12-01T16:00:00Z", end_time: "2026-12-01T17:00:00Z", updated_at: "2026-12-01T17:05:00Z" };
      return state ? [{ status: state.enrichment ?? "enriched", garmin_activity_id: state.pairing ?? null, workout_date: "2026-12-01", raw }] : [];
    }
    if (text.trim().startsWith("SELECT l.status, l.destination_id")) {
      return state?.latest ? [{ status: state.latest, destination_id: state.latestActivity ?? null, source_version: null }] : [];
    }
    if (text.includes("information_schema.columns")) return state?.versionColumn === false ? [] : [{ found: 1 }];
    if (text.includes("ALTER TABLE")) throw new Error("permission denied for table activity_sync_log");
    writes.push({ text, values });
    if (text.includes("INSERT INTO activity_sync_log")) return state?.raced ? [] : [{ id: 1 }];
    return [];
  }) as QueryFn;
  return { sql, writes };
}

describe("applying an action", () => {
  beforeEach(() => resetSourceVersionColumn());

  it("skips a queued workout with one conditional row", async () => {
    const db = fakeDb({ latest: null });
    expect(await applyQueueAction(db.sql, "h-1", "skip", null, ctx)).toEqual({ ok: true, state: "skipped" });
    expect(db.writes).toHaveLength(1);
    expect(db.writes[0].text).toContain("INSERT INTO activity_sync_log");
    expect(db.writes[0].values).toEqual(["h-1", null, "skipped", "h-1", ""]);
  });

  it("marks a workout as a given activity and pairs it", async () => {
    const db = fakeDb({ latest: "rejected" });
    expect(await applyQueueAction(db.sql, "h-1", "mark", "555", ctx)).toEqual({ ok: true, state: "marked" });
    // The Hevy version the user marked, kept with the row.
    expect(db.writes[0].text).toContain("source_version");
    expect(db.writes[0].values).toEqual(["h-1", "555", "manual", "2026-12-01T17:05:00Z", "h-1", "rejected"]);
    expect(db.writes[1].text).toContain("UPDATE workout_enrichment");
    expect(db.writes[1].values).toEqual(["555", "h-1"]);
  });

  it("marks without the version where the ledger has no column for it and the role may not add one", async () => {
    const db = fakeDb({ latest: null, versionColumn: false });
    expect(await applyQueueAction(db.sql, "h-1", "mark", null, ctx)).toEqual({ ok: true, state: "marked" });
    expect(db.writes[0].text).not.toContain("source_version");
    expect(db.writes[0].values).toEqual(["h-1", null, "manual", "h-1", ""]);
  });

  it("undoes the pairing its own mark made when the workout goes back to the queue", async () => {
    const db = fakeDb({ latest: "manual", latestActivity: "555", pairing: "555", enrichment: "uploaded" });
    expect(await applyQueueAction(db.sql, "h-1", "requeue", null, ctx)).toEqual({ ok: true, state: "queued" });
    expect(db.writes[0].values).toEqual(["h-1", null, "unsynced", "h-1", "manual"]);
    expect(db.writes[1].text).toContain("status = 'enriched'");
  });

  it("leaves a pairing the time match made", async () => {
    const db = fakeDb({ latest: "manual", latestActivity: null, pairing: "777", enrichment: "uploaded" });
    await applyQueueAction(db.sql, "h-1", "requeue", null, ctx);
    expect(db.writes).toHaveLength(1);
  });

  it("refuses an action the state does not offer, and writes nothing", async () => {
    const db = fakeDb({ latest: "sent", enrichment: "uploaded" });
    const out = await applyQueueAction(db.sql, "h-1", "skip", null, ctx);
    expect(out).toMatchObject({ ok: false, status: 409 });
    expect(db.writes).toHaveLength(0);
  });

  it("answers 409 when an upload landed between the check and the write", async () => {
    const db = fakeDb({ latest: null, raced: true });
    expect(await applyQueueAction(db.sql, "h-1", "skip", null, ctx)).toMatchObject({ ok: false, status: 409 });
  });

  it("answers 404 for a workout it does not have", async () => {
    const db = fakeDb(null);
    expect(await applyQueueAction(db.sql, "nope", "skip", null, ctx)).toMatchObject({ ok: false, status: 404 });
  });
});

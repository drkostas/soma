import { beforeEach, describe, expect, it, vi } from "vitest";
import { mergeReminders } from "macro-engine-core";
import { scheduleReminders, syncReminders } from "./reminders";

const { scheduled, permission, getReminders } = vi.hoisted(() => ({
  scheduled: new Map<string, Date>(),
  permission: { granted: true },
  getReminders: vi.fn(),
}));
vi.mock("react-native", () => ({ Platform: { OS: "android" } }));
vi.mock("./api", () => ({ getReminders }));
vi.mock("expo-notifications", () => ({
  AndroidImportance: { DEFAULT: 3 },
  SchedulableTriggerInputTypes: { DATE: "date" },
  setNotificationHandler: vi.fn(),
  setNotificationChannelAsync: vi.fn(),
  getPermissionsAsync: async () => permission,
  getAllScheduledNotificationsAsync: async () => [...scheduled.keys()].map((identifier) => ({ identifier })),
  cancelScheduledNotificationAsync: async (id: string) => { scheduled.delete(id); },
  scheduleNotificationAsync: async (r: { identifier: string; trigger: { date: Date } }) => { scheduled.set(r.identifier, r.trigger.date); },
}));

const noon = new Date(2026, 11, 23, 12, 0);
const list = (...on: { id: string; time: string }[]) => mergeReminders(on.map((r) => ({ ...r, enabled: true })));

beforeEach(() => { scheduled.clear(); permission.granted = true; getReminders.mockReset(); });

describe("scheduleReminders", () => {
  it("schedules a week, and leaves out what is past or done today", async () => {
    await scheduleReminders(list({ id: "lunch", time: "13:30" }, { id: "breakfast", time: "08:30" }), ["lunch"], noon);
    expect([...scheduled.keys()].filter((k) => k.includes("2026-12-23"))).toEqual([]);
    expect(scheduled.get("reminder-lunch-2026-12-24T13:30")).toEqual(new Date(2026, 11, 24, 13, 30));
    expect(scheduled.size).toBe(12);
  });

  it("replaces on a new time, cancels what is off, and leaves other notifications alone", async () => {
    scheduled.set("something-else", noon);
    await scheduleReminders(list({ id: "lunch", time: "13:30" }, { id: "dinner", time: "19:30" }), [], noon);
    await scheduleReminders(list({ id: "lunch", time: "14:00" }), [], noon);
    expect(scheduled.get("reminder-lunch-2026-12-23T14:00")).toEqual(new Date(2026, 11, 23, 14, 0));
    expect([...scheduled.keys()].filter((k) => k.includes("lunch"))).toHaveLength(7);
    expect([...scheduled.keys()].some((k) => k.includes("dinner"))).toBe(false);
    expect(scheduled.has("something-else")).toBe(true);
  });
});

describe("syncReminders", () => {
  it("keeps what is scheduled when the server cannot be read or notifications are off", async () => {
    scheduled.set("reminder-lunch-2026-12-24", noon);
    getReminders.mockResolvedValue({ ok: false, error: "no" });
    await syncReminders();
    permission.granted = false;
    await syncReminders();
    expect(getReminders).toHaveBeenCalledTimes(1);
    expect(scheduled.size).toBe(1);
  });

  it("reads once more when something changed during a read", async () => {
    let answer: (v: unknown) => void = () => {};
    getReminders.mockImplementationOnce(() => new Promise((r) => { answer = r; }));
    getReminders.mockResolvedValue({ ok: true, data: { reminders: list(), done_today: [] } });
    const first = syncReminders();
    const second = syncReminders();
    await vi.waitFor(() => expect(getReminders).toHaveBeenCalled());
    answer({ ok: true, data: { reminders: list({ id: "lunch", time: "23:59" }), done_today: [] } });
    await Promise.all([first, second]);
    expect(getReminders).toHaveBeenCalledTimes(2);
    expect(scheduled.size).toBe(0);
  });
});

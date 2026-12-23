/**
 * The reminders to weigh in, log a meal and close the day (#1376), as notifications this phone
 * schedules for itself. Their times are stored with the nutrition profile, and macro-engine-core
 * says which notifications the next days need.
 *
 * A phone cannot ask the server at 13:30 whether lunch is logged, so the next week is scheduled
 * ahead and worked out again when the app opens, when the food log changes, when a setting changes
 * and in the background job. Each notification's id is its reminder and its time, so working it out
 * again touches only what changed and never doubles one.
 */
import { Platform } from "react-native";
import * as Notifications from "expo-notifications";
import { upcomingReminders, type Reminder } from "macro-engine-core";
import { getReminders } from "./api";

const PREFIX = "reminder-";
const CHANNEL = "reminders";
const DAYS = 7;

/** Phones only. The app's web version has no scheduled notifications. */
export const canRemind = Platform.OS !== "web";

if (canRemind) {
  // Shown while the app is open too, since the point is to be seen at that time.
  Notifications.setNotificationHandler({
    handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
  });
}

/** Asks for the permission when it was not asked yet. False when notifications are off for the app. */
export async function allowReminders(): Promise<boolean> {
  if (!canRemind) return false;
  // Android 13 shows its question only once a channel exists.
  await makeChannel();
  const now = await Notifications.getPermissionsAsync();
  return now.granted || (now.canAskAgain && (await Notifications.requestPermissionsAsync()).granted);
}

/** Whether notifications are allowed, without asking. */
export async function remindersAllowed(): Promise<boolean> {
  return canRemind && (await Notifications.getPermissionsAsync()).granted;
}

async function makeChannel(): Promise<void> {
  if (Platform.OS === "android") {
    await Notifications.setNotificationChannelAsync(CHANNEL, { name: "Reminders", importance: Notifications.AndroidImportance.DEFAULT });
  }
}

const two = (n: number) => String(n).padStart(2, "0");
const stamp = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`;

/** Makes the phone's scheduled reminders match the list, and cancels the ones that are not in it any more. */
export async function scheduleReminders(reminders: readonly Reminder[], doneToday: readonly string[], now = new Date()): Promise<number> {
  const wanted = upcomingReminders(reminders, now, { days: DAYS, doneToday }).map((r) => ({ ...r, key: `${PREFIX}${r.id}-${stamp(r.at)}` }));
  const keep = new Set(wanted.map((r) => r.key));
  const there = new Set((await Notifications.getAllScheduledNotificationsAsync()).map((n) => n.identifier));
  for (const key of there) {
    if (key.startsWith(PREFIX) && !keep.has(key)) await Notifications.cancelScheduledNotificationAsync(key);
  }
  const missing = wanted.filter((r) => !there.has(r.key));
  if (missing.length) await makeChannel();
  for (const r of missing) {
    await Notifications.scheduleNotificationAsync({
      identifier: r.key,
      content: { title: r.title, body: r.body },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: r.at, channelId: CHANNEL },
    });
  }
  return wanted.length;
}

let running: Promise<void> | null = null;
let again = false;

/** Reads the list and what is done today, and schedules. When the server cannot be read, what is scheduled stays. */
export function syncReminders(): Promise<void> {
  if (!canRemind) return Promise.resolve();
  // One at a time, and once more when something changed meanwhile, so an older answer never wins.
  if (running) { again = true; return running; }
  running = (async () => {
    do {
      again = false;
      try {
        if (!(await remindersAllowed())) return;
        const r = await getReminders();
        if (r.ok) console.log(`[reminders] ${await scheduleReminders(r.data.reminders, r.data.done_today)} scheduled`);
      } catch (e) {
        // Never take the app down over a reminder.
        console.log(`[reminders] could not schedule: ${(e as Error).message}`);
      }
    } while (again);
  })().finally(() => { running = null; });
  return running;
}

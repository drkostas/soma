/**
 * Turns the lunch reminder on in the installed app and waits until Android shows it (#1293).
 *
 * The unit tests replace expo-notifications with a stand-in, so only a run on Android can show that
 * the permission is asked, that the alarm is set, and that the notification arrives. This script sets
 * lunch to a few minutes from now through the web API, presses the switch in Nutrition settings the way
 * a person does, answers Android's question, leaves the app, and reads the notification back.
 *
 * It needs an emulator with the app on it, built for the server at API_URL. It changes the reminders
 * stored on that server, so the server must be on a test database.
 *
 *   API_URL=http://127.0.0.1:3471 API_TOKEN=... OUT=/tmp/shots node scripts/reminder-on-android.mjs
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";

const API_URL = process.env.API_URL;
const API_TOKEN = process.env.API_TOKEN;
const OUT = process.env.OUT ?? "reminder-shots";
const APP = "dev.gkos.soma";
const MINUTES_AHEAD = 5;
mkdirSync(OUT, { recursive: true });

const run = (args, options = {}) => execFileSync("adb", args, { timeout: 60_000, maxBuffer: 64 << 20, ...options });
const shell = (command) => run(["shell", command], { encoding: "utf8" }).replaceAll("\r", "");
const picture = (name) => writeFileSync(`${OUT}/${name}.png`, run(["exec-out", "screencap", "-p"]));
const say = (text) => console.log(`${shell("date +%T").trim()} ${text}`);

/** What is on the screen, as Android's accessibility tree. Empty while something still moves. */
function screen() {
  try {
    shell("uiautomator dump /sdcard/screen.xml");
    return shell("cat /sdcard/screen.xml");
  } catch {
    return "";
  }
}
const nodes = (xml) => xml.match(/<node [^>]*>/g) ?? [];
const byId = (xml, id) => nodes(xml).find((n) => n.includes(`resource-id="${id}"`));
function tap(node) {
  const [x1, y1, x2, y2] = /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(node).slice(1).map(Number);
  shell(`input tap ${(x1 + x2) >> 1} ${(y1 + y2) >> 1}`);
}

async function until(what, seconds, check) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(1500)) {
    const found = await check();
    if (found) return found;
  }
  picture("failed");
  writeFileSync(`${OUT}/failed.xml`, screen());
  writeFileSync(`${OUT}/failed-log.txt`, shell("logcat -d -s ReactNativeJS:V AndroidRuntime:E | tail -200"));
  throw new Error(`${what} did not happen in ${seconds} seconds`);
}

async function reminders(changes) {
  const res = await fetch(`${API_URL}/api/nutrition/reminders`, {
    method: changes ? "PATCH" : "GET",
    headers: { Authorization: `Bearer ${API_TOKEN}`, "Content-Type": "application/json" },
    ...(changes ? { body: JSON.stringify({ changes }) } : {}),
  });
  if (!res.ok) throw new Error(`the server answered ${res.status}: ${await res.text()}`);
  return (await res.json()).reminders;
}
/** The app's notifications that Android shows now, or an empty text. */
const shown = () =>
  shell("dumpsys notification --noredact")
    .split(/(?=NotificationRecord\()/)
    .filter((r) => r.startsWith("NotificationRecord(") && r.includes(`pkg=${APP} `))
    .join("\n");
const alarms = () => shell("dumpsys alarm").split("\n").filter((l) => l.includes("expo.modules.notifications"));
const permission = () => /POST_NOTIFICATIONS: granted=(true|false)/.exec(shell(`dumpsys package ${APP}`))?.[1];

// Each step must start from the state it is meant to change, or its result would show nothing.
shell(`am force-stop ${APP}`);
await reminders([{ id: "lunch", enabled: false }]);
if (permission() !== "false") throw new Error(`the permission must be off at the start, it is ${permission()}`);
if (alarms().length || shown()) throw new Error("the app already has an alarm or a notification");
say("start: no permission, no alarm, no notification");

const at = shell(`date -d @$(($(date +%s)+${MINUTES_AHEAD * 60})) +%H:%M`).trim();
await reminders([{ id: "lunch", time: at }]);
say(`lunch is set to ${at} and still off`);

shell(`am start -W -a android.intent.action.VIEW -d universal://nutrition-settings ${APP}`);
const lunch = await until("the lunch switch on the screen", 180, () => {
  const xml = screen();
  const found = byId(xml, "reminder-lunch");
  if (found) return found;
  // Health Connect asks for its own permission over the app at the first start.
  if (/healthconnect|health\.connect/i.test(xml)) shell("input keyevent KEYCODE_BACK");
  else if (byId(xml, "reminder-settings") || xml.includes("Nutrition settings")) shell("input swipe 500 1500 500 900 300");
  return null;
});
picture("1-settings");
tap(lunch);

const allow = await until("Android's question about notifications", 60, () => byId(screen(), "com.android.permissioncontroller:id/permission_allow_button"));
picture("2-question");
tap(allow);
await until("the permission", 30, () => permission() === "true");
say("the question was asked and the permission is given");

await until("the switch stored on the server", 60, async () => (await reminders()).find((r) => r.id === "lunch").enabled);
await until("an alarm for the reminder", 60, () => alarms().length > 0);
picture("3-switched-on");
say(`the reminder is on and Android holds ${alarms().length} alarm lines for it`);
const clock = shell("date +%H:%M").trim();
if (clock === at) throw new Error(`the steps took until ${clock}, so the reminder was planned too late to be seen`);
if (shown()) throw new Error("a notification is there before its time");

shell("input keyevent KEYCODE_HOME");
// Android may deliver an alarm that is not exact some minutes late.
const record = await until("the notification", (MINUTES_AHEAD + 15) * 60, shown);
say("the notification is there");
writeFileSync(`${OUT}/notification.txt`, record);
shell("cmd statusbar expand-notifications");
await sleep(3000);
picture("4-notification");
for (const text of ["Log lunch", "Add what you ate for lunch."]) {
  if (!record.includes(text)) throw new Error(`the notification does not say "${text}"`);
}
console.log(record.split("\n").filter((l) => /android\.(title|text)=/.test(l)).map((l) => l.trim()).join("\n"));

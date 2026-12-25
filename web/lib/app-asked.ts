/**
 * Optional note of when the phone app last reached this server (#1468).
 *
 * The app works with whichever server it is pointed at, so a person who runs soma at home cannot see
 * from the app whether it reaches that server. With SOMA_APP_ASKED_FILE set, the time of the app's last
 * request is kept in that file, as one line. Without it nothing is written.
 *
 * ⛔ THE TIME IS ALL THAT IS KEPT. The three headers that mark the app are read, judged and dropped in
 * fromTheApp, and only its yes or no leaves it. No header, address or path may reach the file or a log line.
 */
import { mkdir, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { TZ_HEADER } from "./tz-cookie";

type Env = Record<string, string | undefined>;
type WaitUntil = { waitUntil(promise: Promise<unknown>): void };

/** The app sends many requests at once, and one line a minute answers the question. */
export const NOTE_EVERY_MS = 60_000;

/**
 * Whether the phone app sent this. It carries the app's token and its time zone, and the tailnet mount
 * added the name of the person who asked. A script with the token alone, a browser and a stranger each
 * lack at least one of the three.
 */
export function fromTheApp(headers: Headers, env: Env = process.env): boolean {
  const token = env.SOMA_API_TOKEN?.trim();
  const login = env.SOMA_CHAT_TAILNET_LOGIN?.trim().toLowerCase();
  if (!token || !login) return false;
  return (
    headers.get("authorization") === `Bearer ${token}` &&
    headers.get("tailscale-user-login")?.toLowerCase() === login &&
    !!headers.get(TZ_HEADER)?.trim()
  );
}

/** Replaces the file in one step, so a reader finds the old line or the new one and never half of it. */
async function writeTime(file: string, atMs: number): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(`${file}.new`, `${new Date(atMs).toISOString()}\n`, { mode: 0o600 });
  await rename(`${file}.new`, file);
}

let notedAt = -Infinity;

/**
 * Note the time when the app sent this request, at most once a minute. The request does not wait for the
 * write. Returns the pending write (for the tests), or null when there is nothing to write. Never throws.
 */
export function noteAppAsked(
  req: { headers: Headers },
  event: WaitUntil | undefined,
  env: Env = process.env,
  nowMs: number = Date.now(),
): Promise<void> | null {
  const file = env.SOMA_APP_ASKED_FILE?.trim();
  if (!file || nowMs - notedAt < NOTE_EVERY_MS || !fromTheApp(req.headers, env)) return null;
  notedAt = nowMs;
  const pending = writeTime(file, nowMs).catch((err: NodeJS.ErrnoException) => {
    console.error(`[app-asked] the time could not be written: ${err?.code ?? "unknown error"}`);
  });
  event?.waitUntil(pending);
  return pending;
}

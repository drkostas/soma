/**
 * Sign out everywhere (#1282), as hevy2garmin's dashboard does it.
 *
 * Every session cookie records the epoch it was signed in under, and the auth callback ends a
 * session whose epoch is older than the current one. Raising the epoch by one therefore signs out
 * every browser at once, with no session table. The epoch is one `app_cache` row,
 * `session_epoch` = { n, at }, the row hevy2garmin's dashboard uses for the same button, where
 * `at` is when it was last raised (hevy2garmin writes { n } only).
 *
 * A failure to read never signs anyone out. Signing out everywhere is something the owner asks
 * for, and a database hiccup must not do it for them, or lock them out of the page that shows
 * the hiccup. Nor may a slow database hold up every page, because the auth callback runs on
 * every request, so a read has a time limit and a failed read is not tried again at once.
 */
import type { QueryFn } from "@/lib/db";

export const SESSION_EPOCH_KEY = "session_epoch";

/** How long a reading of the epoch is reused. */
export const SESSION_EPOCH_TTL_MS = 10_000;
/** A read slower than this counts as unknown. */
export const SESSION_EPOCH_READ_TIMEOUT_MS = 1_500;
/** After a failed read, how long before the next one is tried. */
export const SESSION_EPOCH_RETRY_MS = 5_000;

/** The epoch, and when it was last raised in milliseconds (null when the row does not say). */
export interface SessionEpoch {
  n: number;
  at: number | null;
}

// The last epoch this copy of the module read or raised, and when a read last failed. Next builds
// the request gate and the routes as separate bundles, each with its own copy of this module, so
// a raise reaches the other copies when their TTL runs out, within SESSION_EPOCH_TTL_MS.
let remembered: { epoch: SessionEpoch; readAt: number } | null = null;
let failedAt: number | null = null;

function parseEpoch(raw: unknown): SessionEpoch | null {
  const value = typeof raw === "string" ? JSON.parse(raw) : raw;
  const n = Number(value?.n);
  if (!Number.isInteger(n) || n < 0) return null;
  const at = Number(value?.at);
  return { n, at: value?.at != null && Number.isFinite(at) ? at : null };
}

/** The current epoch, n 0 when it was never raised, or null when it cannot be read. */
export async function readSessionEpoch(sql: QueryFn): Promise<SessionEpoch | null> {
  try {
    const rows = await sql`SELECT value FROM app_cache WHERE key = ${SESSION_EPOCH_KEY} LIMIT 1`;
    if (rows.length === 0) return { n: 0, at: null };
    return parseEpoch(rows[0].value);
  } catch {
    return null;
  }
}

async function readWithin(read: () => Promise<SessionEpoch | null>): Promise<SessionEpoch | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), SESSION_EPOCH_READ_TIMEOUT_MS);
  });
  try {
    return await Promise.race([read().catch(() => null), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** Read the epoch now, whatever was remembered. Used at sign-in, where an old reading is not enough. */
export async function freshSessionEpoch(
  read: () => Promise<SessionEpoch | null>,
  now: number = Date.now(),
): Promise<SessionEpoch | null> {
  const epoch = await readWithin(read);
  if (epoch) {
    remembered = { epoch, readAt: now };
    failedAt = null;
  } else {
    failedAt = now;
  }
  return epoch;
}

/**
 * The epoch for the auth callback, read at most once per TTL, and not again within
 * SESSION_EPOCH_RETRY_MS of a failed read. A read that fails gives the last epoch this copy knew,
 * or null when it knew none.
 */
export async function currentSessionEpoch(
  read: () => Promise<SessionEpoch | null>,
  now: number = Date.now(),
): Promise<SessionEpoch | null> {
  if (remembered && now - remembered.readAt < SESSION_EPOCH_TTL_MS) return remembered.epoch;
  if (failedAt !== null && now - failedAt < SESSION_EPOCH_RETRY_MS) return remembered?.epoch ?? null;
  return (await freshSessionEpoch(read, now)) ?? remembered?.epoch ?? null;
}

/** Forget what this copy remembers. For tests. */
export function forgetSessionEpoch(): void {
  remembered = null;
  failedAt = null;
}

/**
 * Raise the epoch by one in a single statement and return it. Throws when it does not land, so
 * the caller can say every browser is still signed in rather than claim it signed them out.
 */
export async function raiseSessionEpoch(sql: QueryFn): Promise<SessionEpoch> {
  const rows = await sql`
    INSERT INTO app_cache (key, value, updated_at)
    VALUES (${SESSION_EPOCH_KEY}, jsonb_build_object('n', 1, 'at', (extract(epoch FROM NOW()) * 1000)::bigint), NOW())
    ON CONFLICT (key) DO UPDATE
      SET value = jsonb_build_object(
            'n', COALESCE((app_cache.value->>'n')::int, 0) + 1,
            'at', (extract(epoch FROM NOW()) * 1000)::bigint),
          updated_at = NOW()
    RETURNING value`;
  const epoch = rows[0] ? parseEpoch(rows[0].value) : null;
  if (!epoch) throw new Error("the new epoch was not returned");
  remembered = { epoch, readAt: Date.now() };
  return epoch;
}

interface EpochToken {
  [key: string]: unknown;
  epoch?: unknown;
  epochPending?: unknown;
  signedInAt?: unknown;
}

/**
 * The session token as the auth callback should keep it, or null to end the session.
 *
 * At sign-in the token takes the current epoch. After that it lives while its epoch is not older
 * than the current one. A token from before this check has no epoch and counts as 0, so the
 * first sign-out-everywhere ends it too. When the epoch cannot be read, the token is kept.
 *
 * A sign-in while the epoch cannot be read is marked pending, with the time of the sign-in,
 * rather than given 0, or the owner would be signed out once the database came back. At its first
 * good read it ends if it was signed in before the epoch was last raised, and otherwise takes the
 * current epoch. The token's own `iat` is no use for this, because Auth.js issues the cookie again
 * on every read and `iat` moves with it.
 */
export function applySessionEpoch<T extends EpochToken>(
  token: T,
  signingIn: boolean,
  current: SessionEpoch | null,
  now: number = Date.now(),
): T | null {
  if (signingIn) {
    return current === null
      ? { ...token, epoch: undefined, epochPending: true, signedInAt: now }
      : { ...token, epoch: current.n, epochPending: undefined, signedInAt: undefined };
  }
  if (current === null) return token;
  if (token.epochPending === true) {
    const signedInAt = Number(token.signedInAt);
    if (current.at !== null && !(signedInAt >= current.at)) return null;
    return { ...token, epoch: current.n, epochPending: undefined, signedInAt: undefined };
  }
  const mine = token.epoch === undefined ? 0 : Number(token.epoch);
  return Number.isFinite(mine) && mine >= current.n ? token : null;
}

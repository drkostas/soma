import { createHash, timingSafeEqual } from "node:crypto";

/**
 * Whether an Authorization header carries `Bearer <secret>`, compared in constant time, as
 * hevy2garmin's web app does it. Both sides are hashed first, so their lengths never differ and
 * the comparison does not stop early on the first wrong character.
 */
export function bearerMatches(header: string | null | undefined, secret: string): boolean {
  if (!secret) return false;
  const m = (header ?? "").match(/^Bearer\s+(.+)$/i);
  if (!m) return false;
  const digest = (s: string) => createHash("sha256").update(s, "utf8").digest();
  return timingSafeEqual(digest(m[1]), digest(secret));
}

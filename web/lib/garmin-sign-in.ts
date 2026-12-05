/**
 * Garmin sign-in from the Connections page (#1282).
 *
 * Three ways in, all through garmin-auth's sign-in client:
 *   1. email and password (`login`),
 *   2. the two-factor code, when Garmin asks for one (`loginMfa`),
 *   3. a ticket from Garmin's own sign-in page, the fallback when Garmin wants a captcha
 *      (`exchange`).
 *
 * By default the client calls the shared sign-in Worker on Cloudflare, because Garmin refuses
 * sign-ins from cloud servers such as Vercel's. With SOMA_DIRECT_GARMIN_LOGIN on, it runs the
 * same Worker code inside this process instead (garmin-auth/sso-local), so the email, password,
 * code and ticket go only to Garmin. That is for a server Garmin accepts sign-ins from, such as
 * one on a home connection. GARMIN_LOGIN_WORKER_URL points the Worker path at a fork's own Worker.
 *
 * The password and code steps run under hevy2garmin's sign-in cooldown, which stops further
 * attempts for a while after Garmin rate-limits one. The password is used for the one request
 * and never stored. Only the session tokens Garmin returns are kept, in the `garmin_tokens` row
 * every Garmin call in soma reads.
 */
import { NextResponse } from "next/server";
import {
  createSsoWorkerClient,
  tokensFromResult,
  type SsoWorkerClient,
  type WorkerLoginResult,
} from "garmin-auth/sso-worker";
import { createLocalSsoClient } from "garmin-auth/sso-local";
import { clearSignInCooldown, signInReply, signInWithCooldown } from "hevy2garmin";
import type { QueryFn } from "@/lib/db";

type Env = Record<string, string | undefined>;

/** SOMA_DIRECT_GARMIN_LOGIN: sign in to Garmin from this server, never through the Worker. */
export function directGarminSignIn(env: Env = process.env): boolean {
  return /^(1|true|yes|on)$/i.test((env.SOMA_DIRECT_GARMIN_LOGIN ?? "").trim());
}

// One per process. Its in-memory session store carries a pending two-factor step from the
// password request to the code request, so a second client would lose it.
let localClient: SsoWorkerClient | null = null;

/** The sign-in client for this server: in this process, or the Worker. */
export function garminSignInClient(env: Env = process.env): SsoWorkerClient {
  if (directGarminSignIn(env)) {
    localClient ??= createLocalSsoClient();
    return localClient;
  }
  return createSsoWorkerClient({ workerUrl: env.GARMIN_LOGIN_WORKER_URL });
}

/**
 * Keep the session tokens of a sign-in that worked, as garmin-auth's DBTokenStore keeps them
 * (nested under `garmin_tokens`, status, type and time restored on every save).
 *
 * This writes through soma's own query function rather than DBTokenStore, because DBTokenStore
 * opens a `pg` connection from DATABASE_URL, and a deploy whose DATABASE_URL names the HTTP
 * database gateway has no such connection.
 */
export async function storeGarminTokens(sql: QueryFn, result: WorkerLoginResult): Promise<void> {
  const tokens = tokensFromResult(result);
  if (!tokens) throw new Error("Garmin signed in but sent no session tokens");
  const credentials = JSON.stringify({ garmin_tokens: tokens });
  await sql`
    INSERT INTO platform_credentials (platform, auth_type, credentials, status, connected_at)
    VALUES ('garmin_tokens', 'oauth', ${credentials}::jsonb, 'active', NOW())
    ON CONFLICT (platform) DO UPDATE
      SET credentials = EXCLUDED.credentials,
          auth_type = EXCLUDED.auth_type,
          status = EXCLUDED.status,
          connected_at = EXCLUDED.connected_at`;
  // The card on the Connections page reads the `garmin` row too. A Garmin email and password the
  // old settings dialog stored there go: nothing reads them since the sign-in keeps only tokens.
  await sql`
    UPDATE platform_credentials
    SET status = 'active', connected_at = NOW(), credentials = credentials - 'password' - 'email'
    WHERE platform = 'garmin'`;
}

/** Store the tokens of a sign-in that worked, then answer with hevy2garmin's words for the result. */
export async function finishSignInStep(sql: QueryFn, result: WorkerLoginResult): Promise<NextResponse> {
  if (result.status === "success") {
    try {
      await storeGarminTokens(sql, result);
    } catch (err) {
      console.error("garmin sign-in: the session could not be stored:", err instanceof Error ? err.message : err);
      return NextResponse.json(
        { status: "error", error: "Garmin signed you in, but soma could not store the session. Try again." },
        { status: 500 },
      );
    }
  }
  const reply = signInReply(result);
  return NextResponse.json(reply.body, { status: reply.httpStatus });
}

/** Step 1: email and password. */
export async function signInWithPassword(sql: QueryFn, email: string, password: string): Promise<NextResponse> {
  const client = garminSignInClient();
  return finishSignInStep(sql, await signInWithCooldown(sql, () => client.login(email, password)));
}

/** Step 2, after Garmin asked for one: the two-factor code. */
export async function signInWithCode(sql: QueryFn, sessionId: string, code: string): Promise<NextResponse> {
  const client = garminSignInClient();
  return finishSignInStep(sql, await signInWithCooldown(sql, () => client.loginMfa(sessionId, code)));
}

/**
 * The fallback: a ticket from Garmin's own sign-in page. It is not held back by the cooldown,
 * because it is the way in that still works while Garmin limits password sign-ins.
 */
export async function signInWithTicket(sql: QueryFn, ticket: string): Promise<NextResponse> {
  const result = await garminSignInClient().exchange(ticket);
  if (result.status === "success") await clearSignInCooldown(sql);
  return finishSignInStep(sql, result);
}

/** The answer when a sign-in step throws instead of returning a result. */
export function signInFailed(err: unknown): NextResponse {
  const message = err instanceof Error ? err.message : String(err);
  console.error("garmin sign-in failed:", message);
  return NextResponse.json({ status: "error", error: `Garmin sign-in failed: ${message}` }, { status: 502 });
}

/**
 * The JSON body of a request, or null when it is not a JSON object or not sent as JSON.
 *
 * A form on another site can post here with the owner's cookie, but only as a form or as plain
 * text. Sending JSON across sites needs the browser to ask first, which nothing here answers.
 */
export async function readJsonObject(req: Request): Promise<Record<string, unknown> | null> {
  if (!/^application\/json\b/i.test(req.headers.get("content-type") ?? "")) return null;
  try {
    const body = await req.json();
    return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

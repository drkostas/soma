/**
 * Garmin sign-in from the Connections page (#1282): the client it picks, the cooldown around the
 * password and code steps, the ticket fallback, and what is stored. Garmin is never called: the
 * sign-in client is replaced, and the database is an in-memory app_cache and platform_credentials.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SSO_WORKER_URL } from "garmin-auth/sso-worker";

const h = vi.hoisted(() => ({
  login: vi.fn(),
  loginMfa: vi.fn(),
  exchange: vi.fn(),
  localLogin: vi.fn(),
  localCreated: 0,
}));

vi.mock("garmin-auth/sso-worker", async (importOriginal) => {
  const real = await importOriginal<typeof import("garmin-auth/sso-worker")>();
  return {
    ...real,
    createSsoWorkerClient: (opts?: { workerUrl?: string }) => ({
      workerUrl: real.createSsoWorkerClient(opts).workerUrl,
      login: h.login,
      loginMfa: h.loginMfa,
      exchange: h.exchange,
    }),
  };
});
vi.mock("garmin-auth/sso-local", () => ({
  createLocalSsoClient: () => {
    h.localCreated++;
    return { workerUrl: "http://garmin-sso.local", login: h.localLogin, loginMfa: vi.fn(), exchange: vi.fn() };
  },
}));

import {
  directGarminSignIn,
  garminSignInClient,
  signInWithCode,
  signInWithPassword,
  signInWithTicket,
  storeGarminTokens,
} from "./garmin-sign-in";

const TOKENS = { di_token: "access-token", di_refresh_token: "refresh-token", di_client_id: "client-id" };
const PASSWORD = "correct horse battery staple";

function fakeDb(opts: { failCredentials?: boolean; garminRow?: Record<string, unknown> } = {}) {
  const cache = new Map<string, unknown>();
  const credentials = new Map<string, { credentials: unknown; status: string }>();
  if (opts.garminRow) credentials.set("garmin", { credentials: opts.garminRow, status: "inactive" });
  const statements: { text: string; values: unknown[] }[] = [];
  const sql = (async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.join("?").replace(/\s+/g, " ").trim();
    statements.push({ text, values });
    if (text.startsWith("SELECT value FROM app_cache WHERE key = ?")) {
      const v = cache.get(values[0] as string);
      return v === undefined ? [] : [{ value: v }];
    }
    if (text.startsWith("INSERT INTO app_cache (key, value, updated_at)")) {
      cache.set(values[0] as string, JSON.parse(values[1] as string));
      return [];
    }
    if (text.startsWith("INSERT INTO platform_credentials")) {
      if (opts.failCredentials) throw new Error("permission denied for table platform_credentials");
      credentials.set("garmin_tokens", { credentials: JSON.parse(values[0] as string), status: "active" });
      return [];
    }
    if (text.startsWith("UPDATE platform_credentials SET status = 'active'")) {
      const row = credentials.get("garmin");
      if (!row) return [];
      // Postgres's `credentials - 'password' - 'email'`, applied only when the statement says it.
      const kept = { ...(row.credentials as Record<string, unknown>) };
      for (const key of ["password", "email"]) if (text.includes(`credentials - '${key}'`) || text.includes(`- '${key}'`)) delete kept[key];
      credentials.set("garmin", { credentials: kept, status: "active" });
      return [];
    }
    throw new Error(`unexpected statement: ${text}`);
  }) as never;
  return { sql, cache, credentials, statements };
}

beforeEach(() => {
  h.login.mockReset();
  h.loginMfa.mockReset();
  h.exchange.mockReset();
  h.localLogin.mockReset();
  vi.unstubAllEnvs();
  vi.stubEnv("SOMA_DIRECT_GARMIN_LOGIN", "");
  vi.stubEnv("GARMIN_LOGIN_WORKER_URL", "");
});
afterEach(() => vi.unstubAllEnvs());

describe("the sign-in client", () => {
  it("is the shared Worker by default, the one garmin-auth points at (#1161)", () => {
    expect(garminSignInClient({}).workerUrl).toBe(DEFAULT_SSO_WORKER_URL);
  });

  it("is a fork's own Worker when GARMIN_LOGIN_WORKER_URL names one", () => {
    expect(garminSignInClient({ GARMIN_LOGIN_WORKER_URL: "https://sso.example.org" }).workerUrl).toBe(
      "https://sso.example.org",
    );
  });

  it("runs in this process with SOMA_DIRECT_GARMIN_LOGIN, one client for every step", () => {
    const before = h.localCreated;
    const a = garminSignInClient({ SOMA_DIRECT_GARMIN_LOGIN: "1" });
    const b = garminSignInClient({ SOMA_DIRECT_GARMIN_LOGIN: "true", GARMIN_LOGIN_WORKER_URL: "https://sso.example.org" });
    expect(a).toBe(b);
    expect(a.workerUrl).toBe("http://garmin-sso.local");
    expect(h.localCreated - before).toBeLessThanOrEqual(1);
  });

  it("reads the flag the way the other true-or-false settings are read", () => {
    for (const on of ["1", "true", "TRUE", "yes", "on", " on "]) expect(directGarminSignIn({ SOMA_DIRECT_GARMIN_LOGIN: on })).toBe(true);
    for (const off of [undefined, "", "0", "false", "no", "off", "enabled"]) {
      expect(directGarminSignIn({ SOMA_DIRECT_GARMIN_LOGIN: off })).toBe(false);
    }
  });
});

describe("signing in with email and password", () => {
  it("stores the session nested as garmin-auth reads it and answers connected", async () => {
    const db = fakeDb({ garminRow: {} });
    h.login.mockResolvedValue({ status: "success", ...TOKENS });
    const res = await signInWithPassword(db.sql, "me@example.org", PASSWORD);
    expect(h.login).toHaveBeenCalledWith("me@example.org", PASSWORD);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "connected" });
    expect(db.credentials.get("garmin_tokens")).toEqual({ credentials: { garmin_tokens: TOKENS }, status: "active" });
    expect(db.credentials.get("garmin")?.status).toBe("active");
  });

  it("removes a Garmin email and password the old settings dialog stored, and keeps the rest of the row", async () => {
    const db = fakeDb({ garminRow: { email: "me@example.org", password: "old-secret", note: "kept" } });
    h.login.mockResolvedValue({ status: "success", ...TOKENS });
    await signInWithPassword(db.sql, "me@example.org", PASSWORD);
    expect(db.credentials.get("garmin")).toEqual({ credentials: { note: "kept" }, status: "active" });
  });

  it("never writes or answers with the password", async () => {
    const db = fakeDb();
    h.login.mockResolvedValue({ status: "success", ...TOKENS });
    const res = await signInWithPassword(db.sql, "me@example.org", PASSWORD);
    expect(JSON.stringify(db.statements)).not.toContain(PASSWORD);
    expect(JSON.stringify(await res.json())).not.toContain(PASSWORD);
  });

  it("passes the two-factor session on and stores nothing yet", async () => {
    const db = fakeDb();
    h.login.mockResolvedValue({ status: "needs_mfa", session_id: "mfa-1", mfa_method: "email" });
    const res = await signInWithPassword(db.sql, "me@example.org", PASSWORD);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "needs_mfa", session_id: "mfa-1", mfa_method: "email" });
    expect(db.credentials.size).toBe(0);
  });

  it("answers 401 for a wrong password and stores nothing", async () => {
    const db = fakeDb();
    h.login.mockResolvedValue({ status: "invalid_credentials" });
    const res = await signInWithPassword(db.sql, "me@example.org", "wrong");
    expect(res.status).toBe(401);
    expect((await res.json()).error).toBe("Incorrect Garmin email or password.");
    expect(db.credentials.size).toBe(0);
  });

  it("keeps the cooldown after Garmin rate-limits, and does not ask Garmin again during it", async () => {
    const db = fakeDb();
    h.login.mockResolvedValue({ status: "rate_limited", retry_after_seconds: 600 });
    const first = await signInWithPassword(db.sql, "me@example.org", PASSWORD);
    expect(first.status).toBe(429);
    expect((await first.json()).retry_after_seconds).toBe(7200);
    expect(db.cache.get("garmin_ratelimit")).toMatchObject({ hits: 1, seconds: 7200 });

    const second = await signInWithPassword(db.sql, "me@example.org", PASSWORD);
    expect(second.status).toBe(429);
    expect((await second.json()).error).toContain("Try again in about 2h");
    expect(h.login).toHaveBeenCalledTimes(1);
  });

  it("clears the cooldown once a sign-in works", async () => {
    const db = fakeDb();
    db.cache.set("garmin_ratelimit", { until: new Date(Date.now() - 1000).toISOString(), hits: 3, seconds: 7200 });
    h.login.mockResolvedValue({ status: "success", ...TOKENS });
    await signInWithPassword(db.sql, "me@example.org", PASSWORD);
    expect(db.cache.get("garmin_ratelimit")).toEqual({ until: null, hits: 0, seconds: 0 });
  });

  it("says the session could not be stored, without the tokens, when the write fails", async () => {
    const db = fakeDb({ failCredentials: true });
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    h.login.mockResolvedValue({ status: "success", ...TOKENS });
    const res = await signInWithPassword(db.sql, "me@example.org", PASSWORD);
    expect(res.status).toBe(500);
    const body = JSON.stringify(await res.json());
    expect(body).toContain("could not store the session");
    expect(body).not.toContain("access-token");
    err.mockRestore();
  });

  it("uses the in-process client when SOMA_DIRECT_GARMIN_LOGIN is on", async () => {
    vi.stubEnv("SOMA_DIRECT_GARMIN_LOGIN", "1");
    const db = fakeDb();
    h.localLogin.mockResolvedValue({ status: "success", ...TOKENS });
    const res = await signInWithPassword(db.sql, "me@example.org", PASSWORD);
    expect(res.status).toBe(200);
    expect(h.localLogin).toHaveBeenCalledOnce();
    expect(h.login).not.toHaveBeenCalled();
  });
});

describe("the two-factor code", () => {
  it("finishes the sign-in with the session id and the code", async () => {
    const db = fakeDb();
    h.loginMfa.mockResolvedValue({ status: "success", ...TOKENS });
    const res = await signInWithCode(db.sql, "mfa-1", "123456");
    expect(h.loginMfa).toHaveBeenCalledWith("mfa-1", "123456");
    expect(await res.json()).toEqual({ status: "connected" });
    expect(db.credentials.has("garmin_tokens")).toBe(true);
  });

  it("is held back by the cooldown too, and records a rate limit Garmin gives it", async () => {
    const db = fakeDb();
    h.loginMfa.mockResolvedValue({ status: "rate_limited", retry_after_seconds: 60 });
    expect((await signInWithCode(db.sql, "mfa-1", "123456")).status).toBe(429);
    expect(db.cache.get("garmin_ratelimit")).toMatchObject({ hits: 1, seconds: 7200 });
    expect((await signInWithCode(db.sql, "mfa-1", "654321")).status).toBe(429);
    expect(h.loginMfa).toHaveBeenCalledTimes(1);
  });

  it("answers a rejected code with words the person can act on", async () => {
    const db = fakeDb();
    h.loginMfa.mockResolvedValue({ status: "mfa_failed", message: "Garmin rejected the code (email)" });
    const res = await signInWithCode(db.sql, "mfa-1", "000000");
    expect(res.status).toBe(401);
    expect((await res.json()).error).toContain("did not accept that code");
    expect(db.credentials.size).toBe(0);
  });
});

describe("the ticket fallback", () => {
  it("exchanges the ticket on the server and stores the session", async () => {
    const db = fakeDb();
    h.exchange.mockResolvedValue({ status: "success", ...TOKENS });
    const res = await signInWithTicket(db.sql, "ST-12345-abcde-cas");
    expect(h.exchange).toHaveBeenCalledWith("ST-12345-abcde-cas");
    expect(await res.json()).toEqual({ status: "connected" });
    expect(db.credentials.get("garmin_tokens")?.credentials).toEqual({ garmin_tokens: TOKENS });
  });

  it("works while a password cooldown runs, and ends it", async () => {
    const db = fakeDb();
    db.cache.set("garmin_ratelimit", { until: new Date(Date.now() + 3_600_000).toISOString(), hits: 1, seconds: 7200 });
    h.exchange.mockResolvedValue({ status: "success", ...TOKENS });
    const res = await signInWithTicket(db.sql, "ST-12345-abcde-cas");
    expect(res.status).toBe(200);
    expect(db.cache.get("garmin_ratelimit")).toEqual({ until: null, hits: 0, seconds: 0 });
  });

  it("passes the service's reason on when the ticket is refused", async () => {
    const db = fakeDb();
    h.exchange.mockResolvedValue({ status: "error", message: "ticket expired" });
    const res = await signInWithTicket(db.sql, "ST-12345-abcde-cas");
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ status: "error", error: "ticket expired" });
    expect(db.credentials.size).toBe(0);
  });
});

describe("storeGarminTokens", () => {
  it("refuses a success that carries no tokens", async () => {
    await expect(storeGarminTokens(fakeDb().sql, { status: "success" })).rejects.toThrow("no session tokens");
  });
});

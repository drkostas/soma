/**
 * The three Garmin sign-in routes (#1282): what each refuses before anything reaches Garmin, what
 * each passes on, and the answer when a step throws.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const h = vi.hoisted(() => ({
  password: vi.fn(),
  code: vi.fn(),
  ticket: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ getDb: () => "sql" }));
vi.mock("@/lib/garmin-sign-in", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/garmin-sign-in")>();
  return { ...real, signInWithPassword: h.password, signInWithCode: h.code, signInWithTicket: h.ticket };
});

import { POST as login } from "./login/route";
import { POST as loginCode } from "./login-code/route";
import { POST as ticket } from "./ticket/route";

const req = (path: string, body: unknown, contentType = "application/json") =>
  new NextRequest(`http://localhost${path}`, {
    method: "POST",
    headers: { "Content-Type": contentType },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

beforeEach(() => {
  for (const f of Object.values(h)) f.mockReset();
  for (const f of Object.values(h)) f.mockResolvedValue(NextResponse.json({ status: "connected" }));
});

describe("POST /api/connections/garmin/login", () => {
  it("passes the trimmed email and the password as typed", async () => {
    const res = await login(req("/api/connections/garmin/login", { email: " me@example.org ", password: " pw " }));
    expect(res.status).toBe(200);
    expect(h.password).toHaveBeenCalledWith("sql", "me@example.org", " pw ");
  });

  it("refuses a missing field or a body that is not JSON", async () => {
    for (const body of [{ email: "me@example.org" }, { password: "pw" }, { email: 1, password: "pw" }, "not json", "[]"]) {
      const res = await login(req("/api/connections/garmin/login", body));
      expect(res.status).toBe(400);
    }
    expect(h.password).not.toHaveBeenCalled();
  });

  it("refuses a body that was not sent as JSON, which is all a form on another site can send", async () => {
    const json = JSON.stringify({ email: "me@example.org", password: "pw" });
    for (const type of ["text/plain", "application/x-www-form-urlencoded", "multipart/form-data; boundary=x", ""]) {
      expect((await login(req("/api/connections/garmin/login", json, type))).status).toBe(400);
      expect((await ticket(req("/api/connections/garmin/ticket", JSON.stringify({ ticket: "ST-1-a" }), type))).status).toBe(400);
    }
    expect((await login(req("/api/connections/garmin/login", json, "application/json; charset=utf-8"))).status).toBe(200);
    expect(h.password).toHaveBeenCalledTimes(1);
    expect(h.ticket).not.toHaveBeenCalled();
  });

  it("answers 502 with the reason when the step throws", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    h.password.mockRejectedValue(new Error("socket hang up"));
    const res = await login(req("/api/connections/garmin/login", { email: "me@example.org", password: "pw" }));
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ status: "error", error: "Garmin sign-in failed: socket hang up" });
    err.mockRestore();
  });
});

describe("POST /api/connections/garmin/login-code", () => {
  it("passes the session and the trimmed code", async () => {
    await loginCode(req("/api/connections/garmin/login-code", { session_id: "mfa-1", mfa_code: " 123456 " }));
    expect(h.code).toHaveBeenCalledWith("sql", "mfa-1", "123456");
  });

  it("refuses without a session or a code", async () => {
    for (const body of [{ session_id: "mfa-1" }, { mfa_code: "1" }, { session_id: "", mfa_code: "1" }, "x"]) {
      expect((await loginCode(req("/api/connections/garmin/login-code", body))).status).toBe(400);
    }
    expect(h.code).not.toHaveBeenCalled();
  });
});

describe("POST /api/connections/garmin/ticket", () => {
  it("takes the ticket out of a pasted address", async () => {
    await ticket(req("/api/connections/garmin/ticket", { ticket: "https://sso.garmin.com/sso/embed?ticket=ST-1-abc-cas" }));
    expect(h.ticket).toHaveBeenCalledWith("sql", "ST-1-abc-cas");
  });

  it("refuses tokens posted the old way, and anything without a ticket", async () => {
    for (const body of [
      { di_token: "a", di_refresh_token: "b", di_client_id: "c" },
      { tokens: { di_token: "a" } },
      { ticket: "https://sso.garmin.com/sso/embed" },
      { ticket: 42 },
    ]) {
      const res = await ticket(req("/api/connections/garmin/ticket", body));
      expect(res.status).toBe(400);
      expect((await res.json()).error).toContain("ticket=ST-");
    }
    expect(h.ticket).not.toHaveBeenCalled();
  });
});

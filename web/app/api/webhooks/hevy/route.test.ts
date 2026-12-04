/**
 * The Hevy webhook (#1281): it refuses every call while no token is set, accepts only Hevy's token,
 * and asks GitHub for a sync run when it does.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "./route";
import { bearerMatches } from "@/lib/bearer";

const hook = (auth?: string, body: unknown = { workoutId: "w1" }) =>
  POST(
    new NextRequest("http://x/api/webhooks/hevy", {
      method: "POST",
      headers: auth ? { authorization: auth } : {},
      body: JSON.stringify(body),
    }),
  );

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset().mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("GITHUB_PAT", "gh-test");
  vi.stubEnv("GITHUB_REPO", "owner/repo");
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("POST /api/webhooks/hevy", () => {
  it("⛔ refuses every call with 503 while HEVY_WEBHOOK_SECRET is unset, and starts nothing", async () => {
    vi.stubEnv("HEVY_WEBHOOK_SECRET", "");
    const res = await hook("Bearer anything");
    expect(res.status).toBe(503);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ["no header", undefined],
    ["the wrong token", "Bearer nope"],
    ["the token without Bearer", "s3cret"],
    ["a longer token that starts with it", "Bearer s3cret-and-more"],
  ])("answers 401 to %s and starts nothing", async (_name, auth) => {
    vi.stubEnv("HEVY_WEBHOOK_SECRET", "s3cret");
    expect((await hook(auth)).status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("asks GitHub for a sync run when Hevy's token comes with the call", async () => {
    vi.stubEnv("HEVY_WEBHOOK_SECRET", "s3cret");
    const res = await hook("Bearer s3cret");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, workoutId: "w1" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.github.com/repos/owner/repo/dispatches");
    expect(JSON.parse(init.body)).toEqual({
      event_type: "sync-trigger",
      client_payload: { source: "hevy-webhook", workoutId: "w1" },
    });
  });

  it("answers 200 to a body that is not JSON, so Hevy does not retry it", async () => {
    vi.stubEnv("HEVY_WEBHOOK_SECRET", "s3cret");
    const res = await POST(
      new NextRequest("http://x/api/webhooks/hevy", { method: "POST", headers: { authorization: "Bearer s3cret" }, body: "not json" }),
    );
    expect(res.status).toBe(200);
  });
});

describe("bearerMatches", () => {
  it("accepts the token after Bearer in any case of the word, and nothing else", () => {
    expect(bearerMatches("Bearer abc", "abc")).toBe(true);
    expect(bearerMatches("bearer abc", "abc")).toBe(true);
    expect(bearerMatches("Bearer abd", "abc")).toBe(false);
    expect(bearerMatches("Bearer ab", "abc")).toBe(false);
    expect(bearerMatches(null, "abc")).toBe(false);
    expect(bearerMatches("Bearer abc", "")).toBe(false);
  });
});

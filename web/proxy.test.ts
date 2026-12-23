import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, type NextFetchEvent } from "next/server";

/**
 * Who gets in where. The proxy is the only gate in front of every page and every /api route, so this
 * table is written from the outside: a request goes in, and what comes back is "open" (the request
 * goes on to the page), "login" (sent to the sign-in page) or a status code.
 */

const state = vi.hoisted(() => ({ session: null as object | null, sessionReads: 0 }));

vi.mock("@/auth", () => ({
  // As next-auth's own wrapper does it: the session is read first, then the handler decides.
  auth: (handler: (req: NextRequest, event: unknown) => unknown) => async (req: NextRequest, event: unknown) => {
    state.sessionReads++;
    return handler(Object.assign(req, { auth: state.session }), event);
  },
}));

const event = { waitUntil() {} } as unknown as NextFetchEvent;

type Ask = { method?: string; headers?: Record<string, string> };

async function ask(path: string, { method = "GET", headers = {} }: Ask = {}): Promise<string> {
  const { default: proxy } = await import("./proxy");
  const res = (await proxy(new NextRequest(`https://soma.example.org${path}`, { method, headers }), event)) as Response;
  if (res.headers.get("x-middleware-next") === "1") return "open";
  if (res.status === 307) return new URL(res.headers.get("location")!).pathname === "/login" ? "login" : "elsewhere";
  return String(res.status);
}

const PAGES = ["/", "/running", "/training", "/nutrition", "/connections", "/login/extra", "/loginx"];
const APIS = ["/api/nutrition/day", "/api/chat", "/api/chat/history", "/api/sync/run", "/api/workout/5", "/api/workout/5/delete"];
const ALWAYS_OPEN = [
  "/login", "/api/auth/session", "/api/auth/callback/github", "/api/webhooks/hevy", "/api/cron/sync",
  "/api/sync/refresh-tokens", "/api/workout/5/image", "/api/activity/5/description", "/api/client-error",
];
const TOKEN = { authorization: "Bearer app-token" };

beforeEach(() => {
  vi.resetModules();
  state.session = null;
  state.sessionReads = 0;
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("DEMO_MODE", "");
  vi.stubEnv("SOMA_API_TOKEN", "app-token");
  vi.stubEnv("SOMA_CHAT_TOKEN", "chat-token");
  vi.stubEnv("SOMA_CHAT_TAILNET_LOGIN", "me@example.org");
  vi.stubEnv("SOMA_DEV_SESSION", "");
  vi.stubEnv("COLLECTOR_URL", "");
});
afterEach(() => vi.unstubAllEnvs());

describe("a private soma", () => {
  it.each([...PAGES, ...APIS])("%s sends a visitor without a session to the sign-in page", async (path) => {
    expect(await ask(path)).toBe("login");
    expect(await ask(path, { method: "POST" })).toBe("login");
    expect(await ask(path, { method: "OPTIONS" })).toBe(path.startsWith("/api/chat") ? "open" : "login");
  });

  it.each([...PAGES, ...APIS])("%s is open with a session", async (path) => {
    state.session = { user: { name: "me" } };
    expect(await ask(path)).toBe("open");
    expect(await ask(path, { method: "POST" })).toBe("open");
  });

  it.each(ALWAYS_OPEN)("%s needs no session", async (path) => {
    expect(await ask(path)).toBe("open");
    expect(await ask(path, { method: "POST" })).toBe("open");
  });

  it("the app's token opens every /api route and no page", async () => {
    for (const path of APIS) expect(await ask(path, { method: "POST", headers: TOKEN }), path).toBe("open");
    for (const path of PAGES) expect(await ask(path, { headers: TOKEN }), path).toBe("login");
  });

  it("a wrong, partial or missing token opens nothing", async () => {
    for (const authorization of ["Bearer app-toke", "Bearer app-token2", "app-token", "Bearer ", "Bearer undefined"]) {
      expect(await ask("/api/nutrition/day", { headers: { authorization } }), authorization).toBe("login");
    }
    vi.stubEnv("SOMA_API_TOKEN", "");
    expect(await ask("/api/nutrition/day", { headers: { authorization: "Bearer " } })).toBe("login");
  });

  it("the chat token and the private network's login open the chat routes only", async () => {
    for (const headers of [{ "x-soma-chat-token": "chat-token" }, { "tailscale-user-login": "Me@Example.org" }] as Record<string, string>[]) {
      expect(await ask("/api/chat", { method: "POST", headers })).toBe("open");
      expect(await ask("/api/nutrition/day", { headers })).toBe("login");
      expect(await ask("/", { headers })).toBe("login");
    }
    expect(await ask("/api/chat", { headers: { "x-soma-chat-token": "chat" } })).toBe("login");
    expect(await ask("/api/chat", { headers: { "tailscale-user-login": "you@example.org" } })).toBe("login");
  });

  it("the local verification session never works on a production build", async () => {
    vi.stubEnv("SOMA_DEV_SESSION", "1");
    expect(await ask("/", { headers: { host: "localhost:3456" } })).toBe("login");
    vi.resetModules();
    vi.stubEnv("NODE_ENV", "development");
    expect(await ask("/", { headers: { host: "localhost:3456" } })).toBe("open");
    expect(await ask("/", { headers: { host: "soma.example.org" } })).toBe("login");
  });
});

describe("the public demo", () => {
  beforeEach(() => vi.stubEnv("DEMO_MODE", "true\n"));

  it.each([...PAGES, ...APIS, ...ALWAYS_OPEN])("%s can be read by anyone", async (path) => {
    expect(await ask(path)).toBe("open");
  });

  it("nothing can be written, the sign-in and cron routes included", async () => {
    for (const path of [...APIS, "/api/auth/signin", "/api/cron/sync", "/api/webhooks/hevy"]) {
      for (const method of ["POST", "PUT", "PATCH", "DELETE"]) expect(await ask(path, { method }), `${method} ${path}`).toBe("403");
    }
  });

  it("the app's token still writes", async () => {
    expect(await ask("/api/nutrition/day", { method: "POST", headers: TOKEN })).toBe("open");
  });
});

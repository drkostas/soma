import { NextResponse, type NextFetchEvent, type NextRequest } from "next/server";
import { noteAppAsked } from "@/lib/app-asked";
import { tailnetIdentityOk } from "@/lib/chat-transport";
import { devSessionAllowed } from "@/lib/dev-session";
import { countVisit } from "@/lib/visit-counter";

const isDev = process.env.NODE_ENV !== "production";

/** Dev-only CORS so the universal Expo app can consume this API cross-origin. */
function withDevCors(res: NextResponse, isApi: boolean): NextResponse {
  if (isDev && isApi) {
    res.headers.set("Access-Control-Allow-Origin", "*");
    res.headers.set("Access-Control-Allow-Methods", "GET,POST,PUT,PATCH,DELETE,OPTIONS");
    res.headers.set("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Soma-TZ");
  }
  return res;
}

/** Permissive CORS applied when a request authenticates via the personal API
    token (the native apps + iOS widgets), so a web client could use it too. */
function withTokenCors(res: NextResponse): NextResponse {
  res.headers.set("Access-Control-Allow-Origin", "*");
  res.headers.set("Access-Control-Allow-Methods", "GET,POST,PUT,PATCH,DELETE,OPTIONS");
  res.headers.set("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Soma-TZ");
  return res;
}

/** Does the request carry the valid personal API token? Lets native clients
    (Expo apps, widgets) reach /api/* without a browser session. Scoped to
    /api/* only — the web UI stays session-gated. */
function hasApiToken(req: { headers: Headers }): boolean {
  const token = process.env.SOMA_API_TOKEN?.trim();
  if (!token) return false;
  return req.headers.get("authorization") === `Bearer ${token}`;
}

/** Does the request carry the shared chat-tunnel token? The Vercel proxy sets it on every
    forwarded /api/chat* request (chat-transport.ts). Scoped to /api/chat* only; the chat routes
    validate it again (requireToken). Without this, the tunnel only worked while DEMO_MODE let
    anonymous requests through — the demo gate was doing the boundary's job (soma#671). */
function hasChatToken(req: { headers: Headers }): boolean {
  const token = process.env.SOMA_CHAT_TOKEN?.trim();
  if (!token) return false;
  return req.headers.get("x-soma-chat-token") === token;
}

/**
 * The answer for every request that is settled without a session, or null for one that needs it.
 * Only a request that gets null here loads next-auth and the database client (#1409).
 */
function withoutSession(req: NextRequest): NextResponse | null {
  const { pathname } = req.nextUrl;
  const isApi = pathname.startsWith("/api/");

  // The chat routes answer their own preflight with an origin allowlist (#670): the
  // browser calls the Mac over the tailnet from https://soma.gkos.dev.
  if (isApi && pathname.startsWith("/api/chat") && req.method === "OPTIONS") return NextResponse.next();

  // Optional error reports from any visitor's browser. The route forwards them only when a
  // collector is configured and always answers 204, so it is open like the page itself.
  if (pathname === "/api/client-error") return NextResponse.next();

  if (isDev && isApi && req.method === "OPTIONS") {
    return withDevCors(new NextResponse(null, { status: 204 }), true);
  }

  // Personal API token: native apps + widgets reach /api/* without a session.
  if (isApi && hasApiToken(req)) return withTokenCors(NextResponse.next());

  // Chat: the shared chat token (the old Vercel proxy) or the tailnet identity that
  // tailscale serve injects (#670) reaches /api/chat* without a session or demo mode.
  if (isApi && pathname.startsWith("/api/chat") && (hasChatToken(req) || tailnetIdentityOk(req))) return NextResponse.next();

  // Demo mode: READ-ONLY. Reads and page views need no auth, but every /api/*
  // handler runs auth-less here, so an anonymous visitor could otherwise POST/
  // DELETE straight into the shared DB (log/close-day/delete-rule/…). Block all
  // mutating methods on /api/* at this single choke point.
  if (process.env.DEMO_MODE?.trim() === "true") {
    const isMutation = ["POST", "PUT", "PATCH", "DELETE"].includes(req.method);
    // The one exception drops the stored answers after new data is published, and checks its caller itself.
    const isRefresh = req.method === "POST" && pathname === "/api/demo/refresh";
    if (isApi && isMutation && !isRefresh) {
      return withDevCors(
        NextResponse.json({ error: "This is a read-only demo." }, { status: 403 }),
        true,
      );
    }
    // The demo's read cache header lives in next.config.ts, because Vercel's CDN did not cache
    // on a header set here.
    return withDevCors(NextResponse.next(), isApi);
  }

  // Always allow auth routes, login page, and the share-card + description APIs, which the sync
  // pipeline and the Strava bridge read without a session. The description route joined them in
  // soma#983: the re-finalize runs on a GitHub runner with no cookie, and a redirect to /login
  // would have it silently push the stored (empty) text instead.
  if (
    pathname.startsWith("/api/auth") ||
    pathname.startsWith("/api/webhooks/") ||
    pathname.startsWith("/api/cron/") ||
    pathname === "/login" ||
    pathname === "/api/sync/refresh-tokens" ||
    pathname.match(/^\/api\/(workout|activity)\/[^/]+\/(image|description)$/)
  ) {
    return NextResponse.next();
  }

  return null;
}

/** Everything else needs a session. The local verification server may stand in for one (soma#854):
    SOMA_DEV_SESSION=1, loopback host, non-production build, all three. */
async function requireSession(req: NextRequest, event: NextFetchEvent) {
  // Loaded here and not at the top: next-auth and the database client are most of what a cold start
  // of this file loads, and the demo and the app's own requests never need them. A failed load
  // throws, so nothing is let through.
  const { auth } = await import("@/auth");
  const gate = auth((authed) => {
    if (!authed.auth && !devSessionAllowed(authed)) return NextResponse.redirect(new URL("/login", authed.url));
    return NextResponse.next();
  });
  // next-auth types its wrapper as a route handler; as the proxy it takes the fetch event and passes it on.
  return gate(req, event as unknown as Parameters<typeof gate>[1]);
}

export default function proxy(req: NextRequest, event: NextFetchEvent) {
  // Optional visit counter: does nothing unless COLLECTOR_URL and COLLECTOR_TOKEN are set.
  countVisit(req, event);
  // Optional note of when the phone app last asked: does nothing unless SOMA_APP_ASKED_FILE is set.
  noteAppAsked(req, event);
  // The public demo serves static, public pages, so next-auth has nothing to do on
  // them. /api still goes through withoutSession, which refuses every write in the demo.
  if (process.env.DEMO_MODE?.trim() === "true" && !req.nextUrl.pathname.startsWith("/api/")) {
    return NextResponse.next();
  }
  return withoutSession(req) ?? requireSession(req, event);
}

// The files of public/ are named one by one and matched to the end, because a pattern such as "anything
// ending in .svg" would also let /api/<anything>.svg past the gate. proxy.test.ts checks both sides.
export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|soma-icon.png|sw\\.js|manifest\\.webmanifest|icons/[\\w-]+\\.png$|offline\\.html$|(?:file|globe|next|vercel|window)\\.svg$).*)",
  ],
};

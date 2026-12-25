import withSerwistInit from "@serwist/next";
import type { NextConfig } from "next";
import { DEMO_API_CDN, DEMO_DATA_TAG, DEMO_PAGE_CDN } from "./lib/demo-cdn";

const withSerwist = withSerwistInit({
  swSrc: "app/sw.ts",
  swDest: "public/sw.js",
  disable: process.env.NODE_ENV === "development",
});

/**
 * The public demo's data moves forward once a day, but every page view (crawlers included) ran
 * its queries, and the demo's database is billed for every minute it is awake after a request
 * (#1233). On a demo build the CDN serves pages for a day instead, then refreshes them in the
 * background, so a page re-renders at most about once a day per URL and region.
 *
 * The demo's read-only API answers get the same treatment. Their header used to be set in the
 * proxy, and Vercel's CDN never cached it: two identical GETs to /api/health/today both came back
 * MISS. A header from these rules is read by the CDN, which is why the pages already came back HIT.
 * The API paths that must reach the function every time stay out: the cron jobs in vercel.json,
 * the chat, the sign-in routes and the webhooks.
 * Each stored answer carries a tag, so that a publish of new data can drop them all (/api/demo/refresh).
 * Only Vercel's CDN reads `Vercel-CDN-Cache-Control`; outside the demo nothing changes.
 */

const nextConfig: NextConfig = {
  // Next can write an AGENTS.md beside the app while it runs. That file does not belong in the repository.
  agentRules: false,
  turbopack: {},
  transpilePackages: ["soma-style"],
  async headers() {
    if (process.env.DEMO_MODE?.trim() !== "true") return [];
    const tag = { key: "Vercel-Cache-Tag", value: DEMO_DATA_TAG };
    return [
      {
        source: "/:path((?!api/|_next/).*)",
        headers: [{ key: "Vercel-CDN-Cache-Control", value: DEMO_PAGE_CDN }, tag],
      },
      {
        source: "/api/:path((?!cron/|chat|auth/|webhooks/).*)",
        headers: [{ key: "Vercel-CDN-Cache-Control", value: DEMO_API_CDN }, tag],
      },
    ];
  },
};

export default withSerwist(nextConfig);

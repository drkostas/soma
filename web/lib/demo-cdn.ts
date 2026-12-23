/** On every stored answer of the demo: pages, API answers and database reads. POST /api/demo/refresh
 *  drops all of them once new data is published. */
export const DEMO_DATA_TAG = "demo-data";

/** How long Vercel's CDN keeps the public demo's pages and read-only API answers (see next.config.ts).
 *  A day, then half a day in which the old copy is still served while a new one is made. The sample
 *  days move every day, so an older copy than that would show the wrong dates. */
export const DEMO_PAGE_CDN = "max-age=86400, stale-while-revalidate=43200";
export const DEMO_API_CDN = "max-age=86400, stale-while-revalidate=43200";

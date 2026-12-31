import { test, expect } from "@playwright/test";

/**
 * Every main page on the demo's data: no request of the page fails, and Training is not empty.
 *
 * The smoke suite only looks at headings, which stay when a request behind the page answers 500. The
 * demo was without 42 tables for weeks while that suite passed. Tagged @live-data, because one
 * job of the pull request check runs on a database with no readings.
 */
const PAGES = ["/", "/running", "/training", "/nutrition", "/sleep", "/activities", "/workouts", "/connections", "/playlist"];

for (const path of PAGES) {
  test(`no request fails on ${path}`, { tag: "@live-data" }, async ({ page, baseURL }, info) => {
    const failed: string[] = [];
    page.on("response", (r) => {
      if (r.url().startsWith(baseURL!) && r.status() >= 400) failed.push(`${r.status()} ${new URL(r.url()).pathname}`);
    });
    page.on("pageerror", (e) => failed.push(`script error: ${e.message}`));
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    // The maps ask another site for their tiles, so they can finish long after the page does.
    const maps = page.locator(".maplibregl-map");
    if (await maps.count()) await expect(page.locator(".maplibregl-map:not([data-drawn])")).toHaveCount(0, { timeout: 30_000 });
    // The charts draw themselves in for about a second and a half.
    await page.waitForTimeout(2000);
    // Kept from every run, passed or not, so a person can look at what the demo shows.
    await info.attach("page", { body: await page.screenshot({ fullPage: true, path: `demo-pages/${path.slice(1) || "home"}.png` }), contentType: "image/png" });
    expect(failed).toEqual([]);
  });
}

test("Training shows a fitness estimate and a plan", { tag: "@live-data" }, async ({ page }) => {
  await page.goto("/training");
  await page.waitForLoadState("networkidle");
  const text = await page.locator("main").innerText();
  expect(text).toMatch(/VDOT\s*\d{2}/);
  expect(text).toMatch(/Half marathon/i);
  expect(text).not.toMatch(/No fitness estimate yet|No (active )?training plan|No plan/i);
});

test("Running shows the routes of the last runs", { tag: "@live-data" }, async ({ page }) => {
  await page.goto("/running");
  await expect(page.getByText(/^\d+ routes$/)).toBeVisible();
});

test("the water card warns of a lot of water with little sodium", { tag: "@live-data" }, async ({ page }) => {
  await page.route("**/api/nutrition/hydration*", async (route) => {
    const day = await (await route.fetch()).json();
    await route.fulfill({ json: { ...day, lowSodium: { hours: 4.2, waterMlPerHour: 1200, sodiumMgPerHour: 50 } } });
  });
  await page.goto("/nutrition");
  await expect(page.getByTestId("hydration-low-sodium")).toContainText("You logged 1.2 L and 50 mg of sodium an hour");
  await page.getByTestId("hydration-card").screenshot({ path: "demo-pages/water-warning.png" });
});

test("the maps survive a change of the window's size", { tag: "@live-data" }, async ({ page }) => {
  // maplibre-gl 6 took away map.transform, and an older react-map-gl read it on every resize (#1435).
  const failed: string[] = [];
  page.on("pageerror", (e) => failed.push(e.message));
  await page.goto("/running");
  await expect(page.locator("canvas.maplibregl-canvas").first()).toBeVisible();
  const before = await page.locator("canvas.maplibregl-canvas").first().evaluate((c) => c.clientWidth);
  await page.setViewportSize({ width: 1000, height: 900 });
  await expect.poll(() => page.locator("canvas.maplibregl-canvas").first().evaluate((c) => c.clientWidth)).not.toBe(before);
  // The map sends its move events right after it takes the new size.
  await page.waitForTimeout(500);
  expect(failed).toEqual([]);
});

test("the weight trajectory says how many calories one kilogram counts as", { tag: "@live-data" }, async ({ page }) => {
  await page.goto("/nutrition?view=trajectory");
  // The athlete logs every day, so the number is their own.
  await expect(page.getByTestId("bodycomp-energy-density")).toContainText(/1 kg of your weight is counted as \d,\d{3} kcal, measured on your \d+ logged days/);
  await page.waitForTimeout(2000);
  await page.screenshot({ fullPage: true, path: "demo-pages/trajectory.png" });
  // The athlete has a year of days and changes the phase twice a year. The goal line belongs to the present phase (#1455).
  const { goalLine, profile, dailyDeficits } = await (await page.request.get("/api/nutrition/body-comp")).json();
  const halfYearAgo = new Date(Date.now() - 200 * 86400000).toISOString().slice(0, 10);
  if (goalLine.length) expect(goalLine[0].date > halfYearAgo).toBe(true);
  // So does the average. Over the whole year it said "-4/day" to a person who eats 300 kcal less than they burn.
  expect(profile.window.start > halfYearAgo).toBe(true);
  // The present day is not over, so it is not in the average before it is closed.
  for (const d of dailyDeficits) if (d.isToday && !d.closed) expect(d.inWindow).toBe(false);
  // Every day of the average was logged, so nothing is said about estimates (#1483).
  expect(profile.window.estimate).toBeNull();
  await expect(page.getByTestId("bodycomp-estimate")).toHaveCount(0);
});

test("the average deficit says that it is an estimate", { tag: "@live-data" }, async ({ page }) => {
  const estimate = "All 12 days are estimates, because not all food was logged. The last weigh-in is from 10 March, and a new one makes the average better.";
  await page.route("**/api/nutrition/body-comp", async (route) => {
    const data = await (await route.fetch()).json();
    await route.fulfill({ json: { ...data, profile: { ...data.profile, window: { ...data.profile.window, active: true, estimate } } } });
  });
  await page.goto("/nutrition?view=trajectory");
  await expect(page.getByTestId("bodycomp-estimate")).toHaveText(estimate);
  await page.waitForTimeout(2000);
  await page.screenshot({ path: "demo-pages/trajectory-estimate.png" });
});

test("the goal line runs across the weight chart when tracking began long before it", { tag: "@live-data" }, async ({ page }) => {
  // On a category axis the line fell straight down at the left edge (#1443).
  const day = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
  await page.route("**/api/nutrition/body-comp", async (route) => {
    const data = await (await route.fetch()).json();
    await route.fulfill({
      json: {
        ...data,
        goalLine: [
          { date: day(-400), weight: 88, bf: 26 },
          { date: day(40), weight: data.profile.targetWeight, bf: data.profile.targetBf },
        ],
      },
    });
  });
  await page.goto("/nutrition?view=trajectory");
  const chart = page.getByTestId("weight-trajectory");
  const line = chart.locator('path.recharts-line-curve[stroke="#f97316"]');
  await expect(line).toBeVisible();
  const plot = (await chart.locator(".recharts-cartesian-grid").boundingBox())!;
  // About 130 of the 210 days shown.
  expect((await line.boundingBox())!.width).toBeGreaterThan(plot.width * 0.4);
  // The tooltip finds the day under the pointer.
  await page.mouse.move(plot.x + 4, plot.y + plot.height / 2);
  await expect(chart.getByText(/^Goal: \d+(\.\d+)? kg$/)).toBeVisible();
  await page.waitForTimeout(2000);
  await page.screenshot({ fullPage: true, path: "demo-pages/trajectory-goal.png" });
});

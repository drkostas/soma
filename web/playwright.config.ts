import { defineConfig, devices } from "@playwright/test";

/**
 * Smoke-test config for soma/web. The specs can run against two kinds of target.
 *
 * A local production build. With `E2E_LOCAL_PORT` set, Playwright starts `next start` on that port
 * of 127.0.0.1 from the build already in `.next`, waits until it answers, runs the specs against
 * it and stops it. The server reads its database and demo mode from the environment it is started
 * in (`DATABASE_URL`, `DEMO_MODE`), so the caller decides both. This is what the pull request
 * check uses (.github/workflows/web-e2e.yml), and no request leaves the machine.
 *
 * A deployment. Without `E2E_LOCAL_PORT` the specs run against `BASE_URL`, which defaults to the
 * public demo (DEMO_MODE, no login). Every request of the run then loads that deployment, so this
 * is for the check after a deploy and the daily check, not for pull requests.
 *
 * See tests/e2e/README.md for the commands.
 */
const localPort = process.env.E2E_LOCAL_PORT?.trim();
const baseURL = localPort
  ? `http://127.0.0.1:${localPort}`
  : process.env.BASE_URL || "https://soma-demo.gkos.dev";

/**
 * Every browser in this suite adds this mark to its user agent. The suite loads
 * pages of a live deployment, and without the mark each run reads as a group of
 * new visitors to anything that counts them. A counter can match the mark and
 * leave these page loads out. The rest of the user agent is the device's own, so
 * code that looks for a browser or a phone in it sees no difference.
 */
const CHECK_MARK = "(deploy check)";
const asCheck = (device: (typeof devices)[string]) => ({
  ...device,
  userAgent: `${device.userAgent} ${CHECK_MARK}`,
});

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  // A deployment can cold-start, so one retry smooths over the first slow hit. A local server has
  // no cold start, and a retry there would only hide a page that fails some of the time.
  retries: localPort ? 0 : 1,
  workers: process.env.CI ? 2 : undefined,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  timeout: 60_000,
  expect: { timeout: 15_000 },
  use: {
    baseURL,
    // Cold starts on the demo deploy can be slow; give navigation headroom.
    navigationTimeout: 30_000,
    actionTimeout: 15_000,
    trace: "on-first-retry",
    screenshot: "only-on-failure",
    ignoreHTTPSErrors: true,
  },
  webServer: localPort
    ? {
        command: `npm run start -- --hostname 127.0.0.1 --port ${localPort}`,
        // Answers without a database, so it says the server is up and nothing more.
        url: `${baseURL}/api/version`,
        // Never test a server that was already there: it may be another build. A taken port fails
        // the run here, with the port named.
        reuseExistingServer: false,
        timeout: 60_000,
        // The server's own log is where a failing page says why, so it goes into the run's output.
        stdout: "pipe",
        stderr: "pipe",
      }
    : undefined,
  projects: [
    {
      name: "desktop",
      use: { ...asCheck(devices["Desktop Chrome"]), viewport: { width: 1440, height: 900 } },
    },
    {
      name: "mobile",
      use: { ...asCheck(devices["Pixel 7"]), viewport: { width: 390, height: 844 } },
    },
  ],
});

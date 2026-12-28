import { expect, test } from "@playwright/test";

/**
 * The server writes a page once, and people in every zone and language open it. A component that asks the
 * browser for the day, the time or the way to write a number while it draws itself for the first time gets
 * another answer than the server did. React then throws that part of the page away and reports error 418.
 * Most of the day the two answers are the same, so the pages are opened on both sides of the date line,
 * where they never are, and once in German, which writes 1.234 for 1,234.
 */
const VISITORS = [
  { timezoneId: "Pacific/Kiritimati", locale: "en-US" },
  { timezoneId: "Pacific/Pago_Pago", locale: "de-DE" },
];
const PATHS = ["/", "/running", "/training", "/nutrition", "/sleep", "/activities", "/workouts", "/connections", "/playlist"];

for (const visitor of VISITORS) {
  test.describe(`a visitor in ${visitor.timezoneId} (${visitor.locale})`, () => {
    test.use(visitor);
    for (const path of PATHS) {
      test(`${path} is drawn as the server sent it`, async ({ page }) => {
        const errors: string[] = [];
        page.on("pageerror", (error) => errors.push(error.message));
        await page.goto(path, { waitUntil: "load" });
        // React takes over the page after it has loaded, and the errors come at that moment.
        await page.waitForTimeout(2000);
        expect(errors).toEqual([]);
      });
    }
  });
}

/**
 * The screens that `.github/workflows/app-pictures.yml` keeps a picture of. soma's own server answers
 * them, with the invented athlete of the public demo (web/demo/README.md), so there is no example data
 * here that could differ from the real answers. The picture job of soma-style says what each field means.
 */

/** Where the job has started soma's server. */
export const server = "http://127.0.0.1:3471";

/**
 * A screen behind "More" has no tab, so its address opens it. After Back the page stands where the row
 * was, so its title is above the picture and the name of the card is what shows.
 */
export const screens = [
  { name: "01-food", shows: ["Day", "Trend"], pages: 8 },
  { name: "02-food-trend", tab: "Trend", shows: ["Trend"], pages: 4 },
  { name: "03-home", tab: "Home", shows: ["Overview"], pages: 8 },
  { name: "04-training", tab: "Training", shows: ["Training"], pages: 8 },
  { name: "05-more", tab: "More", shows: ["Everything beyond the main tabs"], pages: 3 },
  { name: "06-running", link: "running", shows: ["Running"], pages: 8 },
  { name: "07-running-route", row: "route-thumb-0", shows: ["Splits"], pages: 3 },
  { name: "08-back-from-route", back: true, shows: ["Recent routes"] },
  { name: "09-activities", link: "activities", shows: ["Activities"], pages: 6 },
  { name: "10-workouts", link: "workouts", shows: ["Workouts"], pages: 8 },
  { name: "11-workout", row: "workout-row-0", shows: ["Exercises", "Summary"], pages: 3 },
  { name: "12-back-from-workout", back: true, shows: ["Recent workouts"] },
  { name: "13-sleep", link: "sleep", shows: ["Sleep & Recovery"], pages: 8 },
  { name: "14-playlist", link: "playlist", shows: ["Playlist"], pages: 4 },
  { name: "15-playlist-builder", link: "playlist-builder", shows: ["New playlist"], pages: 3 },
  { name: "16-nutrition-settings", link: "nutrition-settings", shows: ["Nutrition settings"], pages: 6 },
  { name: "17-connections", link: "connections", shows: ["Sync Hub"], pages: 8 },
  { name: "18-status", link: "system", shows: ["Status"], pages: 4 },
  { name: "19-sign-in", link: "login", shows: ["Sign in"], pages: 2 },
  { name: "20-privacy", link: "privacy", shows: ["Privacy policy"], pages: 6 },
  { name: "21-live-dj", link: "live-dj", shows: ["Live DJ"], pages: 2 },
  { name: "22-back-from-dj", back: true, shows: [] },
  // Letters at the largest setting of Android, on the screen with the most big numbers in cards.
  { name: "24-home-large-letters", tab: "Home", shows: ["Overview"], pages: 8, letters: 2 },
];

/** What the first screen shows while the server answers 500. */
export const failing = { name: "23-error", shows: ["Couldn't reach soma"] };

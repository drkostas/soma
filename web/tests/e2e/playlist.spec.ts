import { expect, test, type Page, type Route } from "@playwright/test";

/**
 * The music pages, with invented runs and songs. Every request of the pages is answered here, so the
 * suite needs no Spotify and no readings. The pictures go to playlist-pages/, on a phone and on a wide
 * screen and in both colour pairs, so that a person can compare them with the drawing.
 */
const SCREENS = { phone: { width: 390, height: 844 }, desktop: { width: 1440, height: 900 } } as const;
type Screen = keyof typeof SCREENS;
type Pair = "violet" | "red";

const needsSpotify = () => test.skip(!process.env.E2E_SPOTIFY, "this database has no Spotify account, so the page shows the first steps");

// Its service worker would answer requests before this file can.
// The pictures are as sharp as on a phone, and nothing moves in them.
test.use({ serviceWorkers: "block", deviceScaleFactor: 2, contextOptions: { reducedMotion: "reduce" } });

interface Song { track_id: string; name: string; artist_name: string; tempo: number; energy: number; duration_ms: number; genres: string[]; is_skip: boolean; is_half_time: boolean }
const song = (name: string, tempo: number, minutes: number, more: Partial<Song> = {}): Song => ({
  track_id: name.toLowerCase().replace(/ /g, "-"), name, artist_name: "The Paper Lanterns", tempo, energy: 0.7, duration_ms: minutes * 60_000, genres: ["Rock"], is_skip: false, is_half_time: false, ...more,
});

/** The run of the drawing, in parts. */
const RUN = [
  { type: "warmup", duration_s: 480 },
  { type: "easy", duration_s: 390 },
  { type: "tempo", duration_s: 1170 },
  { type: "recovery", duration_s: 222 },
  { type: "cooldown", duration_s: 258 },
];
const RUN_SONGS: Song[][] = [
  [song("Slow Morning", 122, 4.2), song("Open Window", 134, 3.8)],
  [song("Copper Wire", 158, 3.1), song("Paper Boats", 144, 3.4)],
  [song("Long Way Up", 162, 3), song("Static Summer", 148, 3.6), song("Nine Lives", 168, 3.2), song("Salt and Light", 150, 3.5), song("Engine Room", 166, 3.1), song("Last Corner", 170, 2.9, { is_skip: true })],
  [song("Second Wind", 76, 3.7, { is_half_time: true })],
  [song("Walk It Home", 120, 4.3)],
];
const REPEATS = [
  { type: "warmup", duration_s: 600 },
  { type: "repeat", repeat_count: 5, children: [{ type: "interval", duration_s: 180 }, { type: "recovery", duration_s: 150 }] },
  { type: "repeat", repeat_count: 6, children: [{ type: "strides", duration_s: 20 }, { type: "rest", duration_s: 40 }] },
  { type: "cooldown", duration_s: 480 },
];
const OTHERS = [song("Borrowed Bicycle", 160, 3.4), song("Lemon Street", 156, 3.2), song("The Ferry at Nine", 164, 4), song("Half a Map", 80, 3.6), song("Tin Roof", 158, 2.9), song("Ordinary Weather", 161, 3.8)];
const LONG = Array.from({ length: 34 }, (_, i) => song(`Song number ${i + 1}`, 118 + ((i * 13) % 62), 3.2));

interface Answers { segments?: unknown[]; songs?: Song[][]; tracks?: number; live?: unknown }

async function answer(page: Page, { segments = RUN, songs = RUN_SONGS, tracks = 812, live = { state: "stopped" } }: Answers = {}) {
  const sent: Array<{ path: string; method: string; body: unknown }> = [];
  const json = (route: Route, body: unknown) => route.fulfill({ json: body });
  await page.route(/\/api\/playlist\//, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace("/api/playlist/", "");
    const method = request.method();
    if (method !== "GET") sent.push({ path, method, body: request.postDataJSON() });
    if (path === "spotify/library") return json(route, { total_tracks: tracks, tracks_with_bpm: Math.round(tracks * 0.96) });
    if (path === "spotify/playlists") return json(route, [{ id: "long-runs", name: "Long runs", tracks: 64 }, { id: "fast-days", name: "Fast days", tracks: 41 }]);
    if (path === "genres") return json(route, { genres: [{ genre: "Rock", count: "310" }, { genre: "Pop", count: "240" }, { genre: "Electronic", count: "130" }], total: 700 });
    if (path === "garmin-runs" && url.searchParams.get("id")) return json(route, { activity_id: "1", activity_name: "Evening by the canal", segments });
    if (path === "garmin-runs") {
      return json(route, ["Evening by the canal", "Hills before breakfast", "Easy with Alex", "Long one to the lake", "Intervals on the track", "Rain and two bridges"].map((activity_name, i) => ({ activity_id: String(i + 1), activity_name, start_time: new Date(Date.now() - (i * 3 + 2) * 86_400_000).toISOString().slice(0, 19).replace("T", " "), distance: 7_200 + i * 1_350, duration: 2_520 + i * 420 })));
    }
    if (path === "workout-plans") return json(route, [{ id: 1, name: "Forty minutes, easy to fast", sport_type: "running", segments: RUN, total_duration_s: 2520, garmin_workout_id: null, garmin_push_status: "pushed", created_at: new Date().toISOString() }]);
    if (path === "garmin-workouts") return json(route, [{ workout_id: "9", workout_name: "Five times three minutes", sport_type: "running", steps_summary: "10 min warm-up, 5 x 3 min fast, 8 min slow", segments: REPEATS }]);
    if (path === "sessions" && method === "GET") return json(route, [{ id: 4, created_at: new Date(Date.now() - 6 * 86_400_000).toISOString(), garmin_activity_id: "1", spotify_playlist_url: "https://open.spotify.com/playlist/invented", spotify_playlist_id: "invented", workout_name: "Hills before breakfast", song_assignments: { 0: RUN_SONGS[0], 1: RUN_SONGS[1] } }]);
    if (path === "sessions") {
      const wanted = (request.postDataJSON() as { segments: unknown[] }).segments;
      const events = wanted.map((_, index) => ({ type: "segment_done", index, songs: songs[index] ?? [], pool_count: songs[index]?.length ? 26 : 0 }));
      return route.fulfill({ contentType: "text/event-stream", body: [...events, { type: "done", session_id: 7 }].map((e) => `data: ${JSON.stringify(e)}\n\n`).join("") });
    }
    if (path === "tracks") return json(route, OTHERS);
    if (path === "pump-up" && method === "GET") return json(route, [{ ...OTHERS[2], added_at: new Date().toISOString() }]);
    if (path === "spotify/create") return json(route, { playlist_id: "invented", playlist_url: "https://open.spotify.com/playlist/invented" });
    if (path === "dj/hr-defaults") return json(route, { hr_rest: 52, hr_max: 188 });
    if (path === "dj/status") return json(route, live);
    return json(route, {});
  });
  return sent;
}

/** A session that runs since 22 minutes, in the shape in which the player writes it. */
function session(more: Record<string, unknown> = {}) {
  const now = Date.now() / 1000;
  const songs = [...RUN_SONGS[0], ...RUN_SONGS[1], ...RUN_SONGS[2].slice(0, 4)];
  const begun = now - (songs.slice(0, 6).reduce((t, s) => t + s.duration_ms, 0) / 1000 + 96);
  const wanted = [124, 131, 164, 145, 158, 168, 170, 152];
  const play_history = songs.map((s, i) => ({ track_id: s.track_id, name: s.name, artist: s.artist_name, track_bpm: i === 0 ? null : s.tempo, target_bpm: wanted[i], started_at: begun + songs.slice(0, i).reduce((t, x) => t + x.duration_ms, 0) / 1000, duration_ms: s.duration_ms, image_url: null, status: i < 6 ? "played" : i === 6 ? "current" : "queued" }));
  const hr_history = Array.from({ length: 45 }, (_, i) => {
    const ts = begun + (i * (now - begun)) / 44;
    const at = play_history.findLastIndex((e) => e.started_at <= ts);
    return { ts, hr: Math.round(wanted[at] + 4 + 3 * Math.sin(i / 2)), target_bpm: wanted[at] };
  });
  return {
    state: "running", hr: 173, hr_age_s: 45, target_bpm: 170, current_track: "Nine Lives", queued_track: "Salt and Light", ms_remaining: 96_000, no_queue_reason: "already_queued",
    auto_detect: true, context_name: "Long runs", allowed_track_count: 64, play_history, hr_history, ts: now,
    queue_history: play_history.slice(1).map((e, i) => ({ name: e.name, artist: e.artist, target_bpm: e.target_bpm, track_bpm: e.track_bpm, reason: ["initial", "45s_remaining", "track_started", "hr_shift_145_to_158"][i % 4], ts: e.started_at - 45 })),
    ...more,
  };
}

async function open(page: Page, screen: Screen, pair: Pair = "violet", tab: "playlist" | "dj" = "playlist") {
  await page.setViewportSize(SCREENS[screen]);
  await page.addInitScript(([p, t]) => {
    if (!localStorage.getItem("playlist_colours")) localStorage.setItem("playlist_colours", p);
    localStorage.setItem("playlist_active_tab", t);
  }, [pair, tab]);
  await page.goto("/playlist");
  await expect(page.locator(".stadium")).toHaveAttribute("data-pair", pair);
  await page.evaluate(() => document.fonts.ready);
}

const chooseRun = async (page: Page) => {
  await page.getByRole("button", { name: /Evening by the canal/ }).click();
  await expect(page.getByRole("button", { name: "Other run" })).toBeVisible();
};
/** The song of the first line, and one stand of the track that this screen shows. */
const songLine = (page: Page) => page.locator(".st-song .st-name");
const stand = (page: Page, name: string) => page.locator(".st-track:visible").getByRole("button", { name: new RegExp(`^${name},`) });

/** Nothing sticks out at the side, no tempo stands on another one, and the page has the letters of the drawing. */
async function picture(page: Page, name: string, screen: Screen, pair: Pair) {
  await page.mouse.move(0, 0);
  await expect(page.getByText("Looking for other songs…")).toHaveCount(0);
  const wrong = await page.evaluate(() => {
    const out: string[] = [];
    const width = document.documentElement.clientWidth;
    if (document.documentElement.scrollWidth > width) out.push(`the page is ${document.documentElement.scrollWidth} px wide on a screen of ${width}`);
    const scrolls = (el: Element | null): boolean => {
      for (let up = el; up && up !== document.body; up = up.parentElement) if (["auto", "scroll", "hidden"].includes(getComputedStyle(up).overflowX)) return true;
      return false;
    };
    for (const el of document.querySelectorAll(".stadium *, .stadium-sheet *")) {
      const r = el.getBoundingClientRect();
      if (el.children.length || !el.textContent?.trim() || !r.width || el.closest(".sr-only, option")) continue;
      if ((r.right > width + 1 || r.left < -1) && !scrolls(el.parentElement)) out.push(`outside: ${el.textContent.trim().slice(0, 40)}`);
    }
    const letters = [...document.querySelectorAll(".st-track text")].map((t) => ({ r: t.getBoundingClientRect(), s: t.textContent })).filter((t) => t.r.width);
    letters.forEach((a, i) => letters.slice(i + 1).forEach((b) => {
      // The box of a text is higher than its digits, which have no part under the line.
      const over = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
      if (Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left) > 1 && over > Math.min(a.r.height, b.r.height) * 0.45) out.push(`${a.s} on ${b.s}`);
    }));
    if (!document.fonts.check("17px " + getComputedStyle(document.querySelector(".stadium")!).fontFamily.split(",")[0])) out.push("the letters did not load");
    return out;
  });
  const file = `playlist-pages/${name}-${screen}-${pair}`;
  await page.screenshot({ path: `${file}.png`, animations: "disabled" });
  // In one picture of the whole page the bar at the bottom would stand in the middle.
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: `${file}-whole.png`, fullPage: true, animations: "disabled", style: ".st-dock { position: static !important; }" });
  expect(wrong, name).toEqual([]);
}

const LOOKS = (["phone", "desktop"] as const).flatMap((screen) => (["violet", "red"] as const).map((pair) => ({ screen, pair })));

for (const { screen, pair } of LOOKS) {
  test.describe(`on a ${screen} in ${pair}`, () => {
    test("the first steps", async ({ page }) => {
      await answer(page, { tracks: 0 });
      await open(page, screen, pair);
      await expect(page.getByRole("heading", { name: "Before your first run" })).toBeVisible();
      await stand(page, "Nine Lives").click();
      await expect(songLine(page)).toHaveText("Nine Lives");
      await stand(page, "Copper Wire").click();
      await picture(page, "first-steps", screen, pair);
    });

    test("choosing a run", async ({ page }) => {
      needsSpotify();
      await answer(page);
      await open(page, screen, pair);
      await expect(page.getByRole("button", { name: /Rain and two bridges/ })).toBeVisible();
      await picture(page, "choose", screen, pair);
    });

    test("a plan", async ({ page }) => {
      needsSpotify();
      await answer(page);
      await open(page, screen, pair);
      await chooseRun(page);
      await stand(page, "Copper Wire").click();
      await expect(songLine(page)).toHaveText("Copper Wire");
      await expect(page.locator(".st-facts dd")).toHaveText(["42 min", "12", "170"]);
      // The page opens at the track, and the song with its button is there without scrolling.
      await expect(page.getByRole("button", { name: "Other song" })).toBeInViewport({ ratio: 0.5 });
      expect(await page.evaluate(() => scrollY)).toBe(0);
      await expect(page.getByRole("button", { name: "Hear Lemon Street" }).first()).toBeVisible();
      await picture(page, "plan", screen, pair);
    });

    test("a run with music", async ({ page }) => {
      await answer(page, { live: session() });
      await open(page, screen, pair, "dj");
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("Nine Lives");
      await expect(page.getByTestId("dj-hr")).toHaveText("Your heart is at 173");
      await expect(songLine(page)).toHaveText("Salt and Light");
      await picture(page, "now", screen, pair);
    });
  });
}

for (const screen of ["phone", "desktop"] as const) {
  const pair = "violet";
  test.describe(`on a ${screen}`, () => {
    test("a plan without songs, with one song, with many songs and with repeats", async ({ page }) => {
      needsSpotify();
      for (const [name, segments, songs, stands] of [
        ["without-songs", RUN, [], 5],
        ["one-song", RUN.slice(0, 1), [[song("Slow Morning", 122, 4.2)]], 1],
        ["many-songs", [{ type: "easy", duration_s: 6528 }], [LONG], 34],
        ["repeats", REPEATS, [RUN_SONGS[0], RUN_SONGS[2].slice(0, 5), RUN_SONGS[1], [], RUN_SONGS[4]], 11],
      ] as const) {
        await page.unrouteAll();
        await answer(page, { segments: [...segments], songs: songs.map((s) => [...s]) });
        await open(page, screen);
        await chooseRun(page);
        await expect(page.getByText("Choosing songs…")).toHaveCount(0);
        await expect(page.locator(".st-track:visible g[data-i]")).toHaveCount(stands);
        await picture(page, name, screen, pair);
      }
    });

    test("the music before it starts, without a heart rate and with an old one", async ({ page }) => {
      await answer(page);
      await open(page, screen, pair, "dj");
      await expect(page.getByRole("button", { name: "Start" })).toBeVisible();
      await picture(page, "now-before", screen, pair);

      await page.unrouteAll();
      await answer(page, { live: session({ hr: null, hr_age_s: null, hr_history: [], target_bpm: null, queued_track: null, no_queue_reason: "no_hr", play_history: [session().play_history[6]] }) });
      await open(page, screen, pair, "dj");
      await expect(page.getByTestId("dj-hr")).toHaveText("No heart reading yet");
      await picture(page, "now-no-heart", screen, pair);

      await page.unrouteAll();
      await answer(page, { live: session({ hr_age_s: 1500 }) });
      await open(page, screen, pair, "dj");
      await expect(page.getByTestId("dj-hr")).toHaveAttribute("data-hr-tone", "stale");
      await expect(page.getByTestId("dj-hr")).toHaveText("Your heart was at 173, 25 minutes ago");
      await picture(page, "now-old-heart", screen, pair);
    });

    test("what opens over the pages", async ({ page }) => {
      needsSpotify();
      await answer(page);
      await open(page, screen);
      await page.getByRole("button", { name: /^Sources/ }).click();
      await expect(page.getByText("96% of the songs have a tempo (780 of 812)")).toBeVisible();
      await picture(page, "sources", screen, pair);
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: /^Genres/ }).click();
      await page.getByRole("button", { name: "Rock 310" }).click();
      await picture(page, "genres", screen, pair);
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "Pump-up songs" }).click();
      await expect(page.getByRole("dialog").getByText("The Ferry at Nine")).toBeVisible();
      await picture(page, "pump-up", screen, pair);
      await page.keyboard.press("Escape");
      await page.getByRole("tab", { name: /Saved plans/ }).click();
      await picture(page, "saved-plans", screen, pair);
      await page.getByRole("tab", { name: /Playlists/ }).click();
      await picture(page, "playlists", screen, pair);
      await page.getByRole("tab", { name: "Past runs" }).click();
      await chooseRun(page);
      await page.getByRole("button", { name: /^Tempo 160 to 180/ }).click();
      await expect(page.getByLabel("How far away")).toHaveValue("8");
      await picture(page, "part-open", screen, pair);
    });
  });
}

test("the colours are chosen in the settings and stay", async ({ page }) => {
  await answer(page, { tracks: 0 });
  await open(page, "phone");
  await page.getByRole("button", { name: "Settings of these pages" }).click();
  await page.getByRole("radio", { name: /Red and yellow/ }).click();
  await expect(page.locator(".stadium")).toHaveAttribute("data-pair", "red");
  // What opens over the page takes the colours too.
  expect(await page.locator(".stadium-sheet").evaluate((e) => getComputedStyle(e).getPropertyValue("--now"))).toBe("#ffe24a");
  await picture(page, "settings", "phone", "red");
  await page.reload();
  await expect(page.locator(".stadium")).toHaveAttribute("data-pair", "red");
});

test("no other page takes the look", async ({ page }) => {
  const colours = () => page.evaluate(() => [getComputedStyle(document.querySelector("main")!).backgroundColor, getComputedStyle(document.body).fontFamily, getComputedStyle(document.documentElement).getPropertyValue("--color-teal"), getComputedStyle(document.querySelector("aside")!).backgroundColor]);
  await answer(page, { tracks: 0 });
  await page.goto("/connections");
  const before = await colours();
  await page.getByRole("link", { name: "Playlist" }).click();
  await expect(page.locator(".stadium")).toBeVisible();
  expect((await colours())[0]).toBe("rgb(10, 59, 38)");
  expect((await colours()).slice(1)).toEqual(before.slice(1));
  await page.getByRole("link", { name: "Sync" }).click();
  await expect(page.getByRole("heading", { name: "Sync Hub" })).toBeVisible();
  expect(await colours()).toEqual(before);
});

test("everything that the plan page can do", async ({ page }) => {
  needsSpotify();
  const sent = await answer(page);
  await page.route(/open\.spotify\.com/, (route) => route.fulfill({ contentType: "text/html", body: "" }));
  await open(page, "desktop");
  await chooseRun(page);

  // Another song takes the place of the chosen one, on the track and in the list.
  await stand(page, "Copper Wire").click();
  await page.getByRole("button", { name: "Other song" }).click();
  await expect(songLine(page)).not.toHaveText("Copper Wire");
  const other = (await songLine(page).textContent())!;
  expect(OTHERS.map((s) => s.name)).toContain(other);
  await expect(stand(page, "Copper Wire")).toHaveCount(0);
  await expect(page.getByRole("button", { name: `Take out ${other}` })).toBeVisible();

  // The arrows go from song to song.
  await stand(page, "Slow Morning").focus();
  await page.keyboard.press("ArrowRight");
  await expect(songLine(page)).toHaveText("Open Window");

  // Hearing, adding, taking out and putting back a song.
  await page.getByRole("button", { name: "Hear Paper Boats", exact: true }).click();
  await expect(page.locator("iframe[title='Paper Boats on Spotify']")).toBeVisible();
  await page.getByRole("button", { name: "Close the player" }).click();
  await expect(page.locator("iframe[title='Paper Boats on Spotify']")).toHaveCount(0);
  // "Other song" chose one of the alternatives by chance, so this is one of those that are left.
  const added = OTHERS.find((s) => s.name !== other)!.name;
  await page.getByRole("button", { name: `Add ${added}`, exact: true }).first().click();
  await expect(stand(page, added)).toHaveCount(1);
  await page.getByRole("button", { name: "Take out Paper Boats" }).click();
  await expect(stand(page, "Paper Boats")).toHaveCount(0);

  // A changed part gets new songs, and only that part.
  const before = sent.filter((s) => s.path === "sessions").length;
  await page.getByRole("button", { name: /^Cool-down 60 to 90/ }).click();
  await page.getByLabel("Minutes", { exact: true }).fill("6");
  await expect.poll(() => sent.filter((s) => s.path === "sessions").length).toBe(before + 1);
  expect((sent.findLast((s) => s.path === "sessions")!.body as { segments: Array<{ duration_s: number }> }).segments.map((s) => s.duration_s)).toEqual([378]);

  // Adding a part, undoing it, saving the plan and saving to Spotify.
  await page.getByRole("button", { name: "Add a part" }).click();
  await expect(page.locator(".st-facts dd").first()).toHaveText("54 min");
  await page.getByRole("button", { name: "Save plan" }).click();
  await page.getByLabel("Name of the plan").fill("Canal");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect.poll(() => (sent.find((s) => s.path === "workout-plans")?.body as { name: string } | undefined)?.name).toBe("Canal");
  await expect(page.getByText("Choosing songs…")).toHaveCount(0);
  await page.getByRole("button", { name: "Save to Spotify" }).click();
  await expect(page.getByRole("link", { name: "Open in Spotify" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Update the playlist" })).toBeVisible();

  // Going back asks first, because the songs are lost.
  await page.getByRole("button", { name: "Other run" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Other run" }).click();
  await expect(page.getByRole("heading", { name: "Which run?" })).toBeVisible();
});

test("everything that the running page can do", async ({ page }) => {
  let live: unknown = { state: "stopped" };
  const sent: Array<{ path: string; body: unknown }> = [];
  await answer(page);
  await page.route(/\/api\/playlist\/dj\//, async (route) => {
    const path = new URL(route.request().url()).pathname.split("/").pop()!;
    if (path === "status") return route.fulfill({ json: live });
    if (path === "hr-defaults") return route.fulfill({ json: { hr_rest: 52, hr_max: 188 } });
    sent.push({ path, body: route.request().postDataJSON() });
    live = path === "stop" ? { state: "stopped" } : session();
    return route.fulfill({ json: { ok: true } });
  });
  await open(page, "desktop", "violet", "dj");
  await expect(page.getByLabel("At rest")).toHaveValue("52");
  await page.getByRole("button", { name: /^Pump up/ }).click();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByText("17 beats faster than your heart asks")).toBeVisible();
  await page.getByRole("button", { name: "My choice" }).click();
  await expect(page.getByRole("button", { name: /^Genres any/ })).toBeVisible();
  await page.getByRole("button", { name: "Start" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Nine Lives");
  expect(sent[0]).toEqual({ path: "start", body: { hr_rest: 52, hr_max: 188, offset: 17, genres: [], sources: ["liked"] } });
  await expect(page.getByLabel("At rest")).toBeDisabled();
  await page.getByRole("button", { name: "Skip" }).click();
  await expect.poll(() => sent.map((s) => s.path)).toEqual(["start", "skip"]);
  await page.getByRole("button", { name: "Stop" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Nothing plays yet");
  await page.keyboard.press("?");
  await expect(page.getByRole("dialog", { name: "Keys" })).toBeVisible();
});

test("a visitor of the demo can look at an example run", async ({ page }) => {
  await open(page, "desktop", "violet", "dj");
  await page.getByRole("button", { name: "See an example" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Nine Lives");
  await picture(page, "example", "desktop", "violet");
  await page.getByRole("button", { name: "Close the example" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Nothing plays yet");
});

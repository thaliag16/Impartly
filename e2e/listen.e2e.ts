// Phase 2: the player (/listen) in a real browser, against the production build with the
// fake Supabase and the stand-in tone renderer (IMPARTLY_E2E_FAKE_RENDER=1, no model
// download). The briefing is two invented newsletters, one issue each.
//
// Covers: play, pause and resume in place; next and previous newsletter; 15-second skips;
// the highlighted sentence follows playback; every Media Session handler, pressed through
// the instrument probe as the lock screen would; the mic rule (nothing plays while the mic
// is open, Bell cues at the start and end); and axe, 44px targets and one watermelon.

import { createHash } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { buildCue } from "../app/spike/tone";
import { E2E_USER } from "./e2e-user.mjs";
import { installProbe, type Probe } from "./instrument";
import { signIn } from "./sign-in";

const FAKE_SUPABASE = `http://127.0.0.1:${Number(process.env.FAKE_AUTH_PORT ?? 54329)}`;
const WATERMELON_RGB = "rgb(238, 106, 130)";
const LEDGER = "11111111-1111-4111-8111-111111111111";
const HARBOR = "22222222-2222-4222-8222-222222222222";
const FIRST = "First, The Invented Ledger.";
const SECOND = "Finally, Harbor Notes.";

const probe = (page: Page) => page.evaluate(() => JSON.parse(JSON.stringify(window.__probe))) as Promise<Probe>;
const audioState = (page: Page) =>
  page.getByTestId("briefing-audio").evaluate((a: HTMLAudioElement) => ({ paused: a.paused, time: a.currentTime, duration: a.duration }));
const current = (page: Page) => page.getByTestId("current-sentence");
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

async function seedBriefing(page: Page, { answersUsedToday, ...extra }: { answersUsedToday?: number } & Record<string, unknown> = {}) {
  expect((await page.request.post(`${FAKE_SUPABASE}/__e2e/reset`)).ok()).toBe(true);
  const login = await page.request.post(`${FAKE_SUPABASE}/auth/v1/token?grant_type=password`, {
    data: { email: E2E_USER.email, password: E2E_USER.password },
  });
  const userId = (await login.json()).user.id as string;
  const now = Date.now();
  const r = await page.request.post(`${FAKE_SUPABASE}/__e2e/seed-briefing`, {
    data: {
      user_id: userId,
      feeds: [
        { id: LEDGER, title: "The Invented Ledger", feed_url: "https://ledger.invented.example/rss" },
        { id: HARBOR, title: "Harbor Notes", feed_url: "https://harbor.invented.example/rss" },
      ],
      newsletters: [
        // The newest issue's newsletter comes first (no saved order).
        { id: "aaaaaaaa-0000-4000-8000-000000000001", feed_id: LEDGER, subject: "Larkspur Robotics raises a round", received_at: new Date(now - 3_600_000).toISOString() },
        { id: "aaaaaaaa-0000-4000-8000-000000000002", feed_id: HARBOR, subject: "Ferry timetable changes", received_at: new Date(now - 7_200_000).toISOString() },
      ],
      summaries: [
        { newsletter_id: "aaaaaaaa-0000-4000-8000-000000000001", summary_text: "Larkspur Robotics raised 40 million dollars. Fernhill Capital led it. The company builds warehouse robots and plans to hire sixty engineers next year." },
        { newsletter_id: "aaaaaaaa-0000-4000-8000-000000000002", summary_text: "The harbor ferry adds two evening trips. They start in March. Fares stay the same, and the new boats run every forty minutes after six." },
      ],
      answer_usage:
        answersUsedToday === undefined ? [] : [{ day: new Date().toISOString().slice(0, 10), answers: answersUsedToday }],
      ...extra,
    },
  });
  expect(r.ok()).toBe(true);
}

async function checkScreen(page: Page, label: string) {
  const axe = await new AxeBuilder({ page }).include("main").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(
    axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`),
    `${label}: axe violations`,
  ).toEqual([]);
  const small = await page.locator("main").evaluate((main) =>
    [...main.querySelectorAll("button, a[href], input, select")]
      .filter((el) => (el as HTMLElement).offsetParent !== null)
      .map((el) => ({ el, r: el.getBoundingClientRect() }))
      .filter(({ r }) => r.width < 44 || r.height < 44)
      .map(({ el, r }) => `${el.tagName} "${el.textContent?.trim().slice(0, 20)}" ${Math.round(r.width)}x${Math.round(r.height)}`),
  );
  expect(small, `${label}: touch targets under 44px`).toEqual([]);
  const watermelon = await page.locator("body").evaluate(
    (body, rgb) =>
      [...body.querySelectorAll("*")].filter((el) => (el as HTMLElement).offsetParent !== null && getComputedStyle(el).backgroundColor === rgb).length,
    WATERMELON_RGB,
  );
  expect(watermelon, `${label}: watermelon controls`).toBe(1);
}

async function open(page: Page, options: { answersUsedToday?: number } = {}) {
  await page.addInitScript(installProbe);
  await seedBriefing(page, options);
  await signIn(page, "/listen");
  await expect(page).toHaveURL(/\/listen$/);
  await expect(button(page, "Play")).toBeEnabled({ timeout: 30_000 });
  await expect(page.getByTestId("player-status")).toHaveText("Paused");
}

async function play(page: Page) {
  await button(page, "Play").click();
  await expect(page.getByTestId("player-status")).toHaveText("Playing");
}

test("a loading screen covers the player while the audio is prepared, then gets out of the way", async ({ page }) => {
  await page.addInitScript(installProbe);
  await seedBriefing(page);
  await signIn(page, "/");
  // The stand-in renderer, slowed (test builds only) so the loading screen can be seen.
  await page.goto("/listen?renderDelayMs=250");
  const loading = page.getByTestId("loading-screen");
  await expect(loading).toBeVisible();
  await expect(loading.getByRole("status")).toContainText("Recording your briefing");
  await expect(loading).toContainText(/\d+ of \d+ sentences? ready\./);
  const bar = loading.getByRole("progressbar", { name: "Recording your briefing" });
  await expect(bar).toHaveAttribute("aria-valuemin", "0");
  await expect(bar).toHaveAttribute("aria-valuemax", "100");
  await expect(page.locator("main")).toHaveAttribute("aria-busy", "true");
  // Accessible while it shows (the player's watermelon Ask is behind it and disabled).
  const axe = await new AxeBuilder({ page }).include("main").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(axe.violations.map((v) => v.id)).toEqual([]);
  await expect(loading).toBeHidden({ timeout: 30_000 });
  await expect(page.locator("main")).not.toHaveAttribute("aria-busy", "true");
  await expect(button(page, "Play")).toBeEnabled();
});

test("while the briefing renders, the loading screen says roughly how long is left (polish iteration 6)", async ({ page }) => {
  await seedBriefing(page);
  await signIn(page, "/");
  // The stand-in renders three at a time (the render look-ahead), so they finish in bunches
  // 2 s apart: the estimate waits for 2 s of timed rendering, never a bunch alone.
  await page.goto("/listen?renderDelayMs=2000");
  const detail = page.getByTestId("loading-screen").locator(".px-loading-detail");
  await expect(detail).toHaveText(/^[1-9]\d* of \d+ sentences ready\.$/, { timeout: 15_000 });
  await expect(detail).toHaveText(/^\d+ of \d+ sentences ready\. (Less than a minute|About a minute) left\.$/, { timeout: 15_000 });
  await expect(page.getByTestId("loading-screen")).toBeHidden({ timeout: 30_000 });
  await expect(button(page, "Play")).toBeEnabled();
});

test("home links to the player, and signed out it goes to sign-in", async ({ page }) => {
  await page.goto("/listen");
  await expect(page).toHaveURL(/\/login\?next=%2Flisten$/);
  await signIn(page, "/");
  await page.getByRole("link", { name: "Listen" }).click();
  await expect(page).toHaveURL(/\/listen$/);
});

test("the screen matches the look rules while paused and playing", async ({ page }) => {
  await open(page);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Your briefing");
  await expect(page.getByTestId("voice")).toContainText("Heart");
  await expect(page.getByTestId("speed")).toHaveText("1.00x");
  await expect(current(page)).toHaveText(/^Here is your briefing: 2 stories from 2 newsletters\.$/);
  await expect(current(page)).toHaveCSS("background-color", "rgb(248, 196, 203)"); // blush
  await checkScreen(page, "paused");
  await play(page);
  await expect(button(page, "Pause")).toBeVisible();
  await checkScreen(page, "playing");
});

test("pause holds the position and Play resumes from it", async ({ page }) => {
  await open(page);
  await play(page);
  await expect.poll(async () => (await audioState(page)).time).toBeGreaterThan(1);
  await button(page, "Pause").click();
  await expect(page.getByTestId("player-status")).toHaveText("Paused");
  const paused = await audioState(page);
  expect(paused.paused).toBe(true);
  await page.waitForTimeout(700);
  expect((await audioState(page)).time).toBeCloseTo(paused.time, 2);
  await play(page);
  await expect.poll(async () => (await audioState(page)).time).toBeGreaterThan(paused.time + 0.2);
  expect((await audioState(page)).time).toBeLessThan(paused.time + 3);
});

test("the highlighted sentence follows playback", async ({ page }) => {
  await open(page);
  await play(page);
  const seen: number[] = [];
  for (let i = 0; i < 12; i++) {
    await page.waitForTimeout(400);
    const { time } = await audioState(page);
    const el = current(page);
    const index = Number(await el.getAttribute("data-index"));
    const start = Number(await el.getAttribute("data-start"));
    const end = Number(await el.getAttribute("data-end"));
    // Within a frame or two of the clock: inside the sentence or the pause after it.
    expect(time, `sentence ${index}`).toBeGreaterThanOrEqual(start - 0.25);
    expect(time, `sentence ${index}`).toBeLessThanOrEqual(end + 0.5 + 0.25);
    seen.push(index);
  }
  expect(seen).toEqual([...seen].sort((a, b) => a - b));
  expect(seen.at(-1)!).toBeGreaterThan(seen[0]);
});

test("next and previous newsletter, and 15-second skips", async ({ page }) => {
  await open(page);
  await play(page);
  await button(page, "Next newsletter").click();
  await expect(current(page)).toHaveText(FIRST);
  await expect(page.getByTestId("now-playing")).toHaveText("The Invented Ledger");
  await expect(page.getByTestId("where")).toContainText("1 of 2");
  await button(page, "Next newsletter").click();
  await expect(current(page)).toHaveText(SECOND);
  await expect(page.getByTestId("now-playing")).toHaveText("Harbor Notes");
  await button(page, "Previous newsletter").click(); // just started: the one before
  await expect(current(page)).toHaveText(FIRST);
  expect((await audioState(page)).paused).toBe(false);

  await button(page, "Pause").click();
  const before = (await audioState(page)).time;
  await button(page, "+15s forward").click();
  expect((await audioState(page)).time).toBeCloseTo(before + 15, 1);
  await button(page, "-15s back").click();
  expect((await audioState(page)).time).toBeCloseTo(before, 1);
});

test("lock-screen controls: every Media Session handler works", async ({ page }) => {
  await open(page);
  const handlers = await page.evaluate(() => Object.keys(window.__probe.handlers).filter((k) => window.__probe.handlers[k]));
  expect(handlers.sort()).toEqual(["nexttrack", "pause", "play", "previoustrack", "seekbackward", "seekforward", "seekto"]);
  const press = (action: string) => page.evaluate((a) => window.__probe.handlers[a]?.(), action);
  const session = () =>
    page.evaluate(() => ({ title: navigator.mediaSession.metadata?.title, artist: navigator.mediaSession.metadata?.artist, state: navigator.mediaSession.playbackState }));

  expect(await session()).toEqual({ title: "Your briefing", artist: "Impartly", state: "paused" });
  // A first tap on the screen (browsers start sound only after one), then the lock screen.
  await play(page);
  await press("pause");
  await expect(page.getByTestId("player-status")).toHaveText("Paused");
  expect((await session()).state).toBe("paused");
  await press("play");
  await expect(page.getByTestId("player-status")).toHaveText("Playing");
  expect((await session()).state).toBe("playing");
  await press("nexttrack");
  await expect(current(page)).toHaveText(FIRST);
  await expect.poll(async () => (await session()).title).toBe("The Invented Ledger");
  await press("nexttrack");
  await expect(current(page)).toHaveText(SECOND);
  await expect.poll(async () => (await session()).title).toBe("Harbor Notes");
  await press("previoustrack");
  await expect(current(page)).toHaveText(FIRST);
  await press("pause");
  await expect(page.getByTestId("player-status")).toHaveText("Paused");
  expect((await session()).state).toBe("paused");
  const before = (await audioState(page)).time;
  await press("seekforward");
  expect((await audioState(page)).time).toBeCloseTo(before + 15, 1);
  await press("seekbackward");
  expect((await audioState(page)).time).toBeCloseTo(before, 1);
  // The probe passes only { action }; seekto without a time leaves the place alone.
  await press("seekto");
  expect((await audioState(page)).time).toBeCloseTo(before, 1);
});

test("nothing plays while the mic is open; the Bell cues mark the start and end", async ({ page }) => {
  await open(page);
  await play(page);
  await expect.poll(async () => (await audioState(page)).time).toBeGreaterThan(1);

  // Right after the mic opens, try to restart the briefing the ways a listener could.
  await page.evaluate(() => {
    window.__probe.attackOnMicOpen = true;
  });
  await page.getByRole("button", { name: "Ask" }).click();
  await expect.poll(async () => (await probe(page)).micOpens).toBe(1);
  await expect.poll(async () => (await probe(page)).attacks).toContain("Media Session play");

  // And again while listening: on screen, lock screen, and a skip.
  await expect(page.getByTestId("player-status")).toContainText("Listening");
  await checkScreen(page, "listening");
  await expect(button(page, "Play")).toBeDisabled();
  await page.evaluate(() => window.__probe.handlers.play?.());
  await page.evaluate(() => window.__probe.handlers.nexttrack?.());
  await page.waitForTimeout(300);
  expect((await audioState(page)).paused).toBe(true);

  // Listening ends on its own (end of speech, nobody speaking, or the 10 s cap; never a
  // fixed timer), then the briefing resumes on its own and the mic is closed.
  await expect(page.locator("main")).toHaveAttribute("data-ask-end", /^(done|no_speech|max)$/, { timeout: 15_000 });
  // The recording is transcribed on the device (the stand-in transcriber in UI tests).
  // A heard question is answered aloud first (the stand-in answer takes several seconds).
  await expect(page.getByTestId("player-status")).toHaveText(/You asked: "stand-in question, \d+\.\d seconds"|I did not hear a question/, {
    timeout: 20_000,
  });
  await expect.poll(async () => (await audioState(page)).paused).toBe(false);
  const result = await probe(page);
  expect(result.micCloses).toBe(1);
  expect(result.micLive).toBe(0);
  expect(result.violations).toEqual([]);
  expect(result.otherAudio).toEqual([]);

  const audible = result.cuePlays.filter((p) => !p.muted);
  const starts = audible.filter((p) => p.id === "cue-start");
  const ends = audible.filter((p) => p.id === "cue-end");
  expect(starts).toHaveLength(1);
  expect(ends).toHaveLength(1);
  expect(starts[0].micLive).toBeGreaterThan(0);
  expect(ends[0].micLive).toBe(0);
  const hash = async (src: string) =>
    page.evaluate(async (url) => {
      const data = await (await fetch(url)).arrayBuffer();
      const digest = await crypto.subtle.digest("SHA-256", data);
      return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
    }, src);
  const expected = async (starting: boolean) =>
    createHash("sha256").update(new Uint8Array(await buildCue("bell", starting).arrayBuffer())).digest("hex");
  expect(await hash(starts[0].src)).toBe(await expected(true));
  expect(await hash(ends[0].src)).toBe(await expected(false));
});

test("Ask stops listening about 0.6 s after the question ends, speaks the answer, then resumes at the same sentence", async ({ page }) => {
  // A scripted mic: 1.2 s of a voice-like tone, then silence (Chrome's fake device never goes quiet).
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const ctx = new AudioContext();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = 220;
      gain.gain.value = 0.3;
      gain.gain.setValueAtTime(0, ctx.currentTime + 1.2);
      const out = ctx.createMediaStreamDestination();
      osc.connect(gain).connect(out);
      osc.start();
      return out.stream;
    };
  });
  await open(page);
  await play(page);
  const asked = Date.now();
  await page.getByRole("button", { name: "Ask" }).click();
  await expect(page.getByTestId("player-status")).toContainText("Listening");
  const before = await current(page).textContent();
  await expect(page.locator("main")).toHaveAttribute("data-ask-end", "done", { timeout: 8_000 });
  // Cue, 1.2 s of speech and 0.6 s of quiet: well under the 5 s no-speech and 10 s caps.
  expect(Date.now() - asked).toBeLessThan(5_000);
  // The recording starts after the start Bell, so it holds the rest of the tone plus the
  // 0.6 s of quiet: more than the quiet alone, and nothing like the 5 s or 10 s caps.
  const status = page.getByTestId("player-status");
  // The question goes to /api/answer (the stand-in answerer in UI tests), the answer is
  // spoken sentence by sentence, then its source, all with the mic closed.
  await expect(status).toHaveText(
    /^You asked: "stand-in question, \d+\.\d seconds"\. This is a stand-in answer about The Invented Ledger\. It came from the newsletter\. Source: The Invented Ledger\.$/,
    { timeout: 15_000 },
  );
  const seconds = Number((await status.textContent())!.match(/(\d+\.\d) seconds/)![1]);
  expect(seconds).toBeGreaterThan(0.6);
  expect(seconds).toBeLessThan(2.5);
  // Time from the end of the recording to the first answer audio, for the latency harness.
  await expect(page.locator("main")).toHaveAttribute("data-answer-ms", /^\d+$/);
  const answer = await page.getByTestId("answer-audio").evaluate((a: HTMLAudioElement) => ({ played: a.played.length, muted: a.muted }));
  expect(answer.played).toBeGreaterThan(0);
  expect(answer.muted).toBe(false);
  const result = await probe(page);
  expect(result.micLive).toBe(0);
  expect(result.violations).toEqual([]);
  expect(result.otherAudio).toEqual([]);
  // Then the briefing picks up where it paused.
  await expect.poll(async () => (await audioState(page)).paused).toBe(false);
  await expect(current(page)).toHaveText(before!);
});

test("a first question while the listening model downloads shows its progress, then is answered", async ({ page }) => {
  // The stand-in transcriber takes 4 s to "download" here (longer than the question).
  await page.addInitScript(() => {
    (window as unknown as { __impartlyFakeSttLoadMs?: number }).__impartlyFakeSttLoadMs = 4_000;
    navigator.mediaDevices.getUserMedia = async () => {
      const ctx = new AudioContext();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = 220;
      gain.gain.value = 0.3;
      gain.gain.setValueAtTime(0, ctx.currentTime + 1.2);
      const out = ctx.createMediaStreamDestination();
      osc.connect(gain).connect(out);
      osc.start();
      return out.stream;
    };
  });
  await open(page);
  await play(page);
  await page.getByRole("button", { name: "Ask" }).click();
  await expect(page.locator("main")).toHaveAttribute("data-ask-end", "done", { timeout: 8_000 });
  const loading = page.getByTestId("loading-screen");
  await expect(loading).toContainText("Getting ready to listen");
  await expect(loading).toContainText(/Downloading the listening model, \d+%\. This happens once/);
  await expect(loading.getByRole("progressbar")).toHaveAttribute("aria-valuenow", /^\d+$/);
  // Then it is answered as usual.
  await expect(page.getByTestId("player-status")).toContainText("Source: The Invented Ledger.", { timeout: 15_000 });
});

test("with today's answers used up, Ask says so at once, without opening the mic", async ({ page }) => {
  await open(page, { answersUsedToday: 10 });
  await play(page);
  await page.getByRole("button", { name: "Ask" }).click();
  await expect(page.getByTestId("player-status")).toHaveText("You have used today's answers. They reset at midnight UTC.");
  const result = await probe(page);
  expect(result.micOpens).toBe(0);
  await expect(page.getByTestId("loading-screen")).toHaveCount(0);
});

async function seedEmpty(page: Page, feeds: { id: string; title: string; feed_url: string }[]) {
  expect((await page.request.post(`${FAKE_SUPABASE}/__e2e/reset`)).ok()).toBe(true);
  const login = await page.request.post(`${FAKE_SUPABASE}/auth/v1/token?grant_type=password`, {
    data: { email: E2E_USER.email, password: E2E_USER.password },
  });
  const userId = (await login.json()).user.id as string;
  const r = await page.request.post(`${FAKE_SUPABASE}/__e2e/seed-briefing`, { data: { user_id: userId, feeds, newsletters: [], summaries: [] } });
  expect(r.ok()).toBe(true);
}

test("with nothing new, Listen offers Get my briefing now as the main action", async ({ page }) => {
  await seedEmpty(page, [{ id: LEDGER, title: "The Invented Ledger", feed_url: "https://ledger.invented.example/rss" }]);
  await signIn(page, "/listen");
  await expect(page).toHaveURL(/\/listen$/);
  const offer = page.getByTestId("empty-offer");
  await expect(offer).toContainText("Nothing new yet");
  const button = offer.getByRole("button", { name: "Get my briefing now" });
  await expect(button).toBeEnabled({ timeout: 30_000 });
  // It takes the one watermelon from Ask (there is nothing to ask about yet).
  await checkScreen(page, "empty briefing");
  await expect(button).toHaveCSS("background-color", WATERMELON_RGB);
  // The pull is the UI tests' stand-in, which finds nothing new: it says so plainly.
  await button.click();
  await expect(offer.getByRole("status")).toHaveText("Nothing new to fetch yet. Your next briefing comes at your delivery time.", { timeout: 30_000 });
});

test("with no newsletters picked, Listen sends you to pick some", async ({ page }) => {
  await seedEmpty(page, []);
  await signIn(page, "/listen");
  await expect(page).toHaveURL(/\/listen$/);
  const offer = page.getByTestId("empty-offer");
  await expect(offer).toContainText("No newsletters picked yet");
  await offer.getByRole("link", { name: "Pick newsletters" }).click();
  await expect(page).toHaveURL(/\/newsletters$/);
});

test("with two reports, Listen plays one at a time and lets you switch (run 56)", async ({ page }) => {
  const MORNING = "33333333-3333-4333-8333-333333333333";
  const EVENING = "44444444-4444-4444-8444-444444444444";
  await page.addInitScript(installProbe);
  await seedBriefing(page, {
    tier: "paid",
    reports: [
      { id: MORNING, name: "My briefing", created_at: "2026-12-01T00:00:00Z", feed_ids: [LEDGER] },
      { id: EVENING, name: "Evening", delivery_time: "18:00:00", created_at: "2026-12-02T00:00:00Z", feed_ids: [HARBOR] },
    ],
  });
  await signIn(page, "/listen");
  await expect(button(page, "Play")).toBeEnabled({ timeout: 30_000 });

  // The first report, with only its own newsletter.
  const choice = page.getByRole("navigation", { name: "Reports" });
  await expect(choice.getByRole("link", { name: "My briefing" })).toHaveAttribute("aria-current", "page");
  await expect(choice.getByRole("link", { name: "Evening" })).not.toHaveAttribute("aria-current", "page");
  await play(page);
  await button(page, "Next newsletter").click();
  await expect(page.getByTestId("now-playing")).toHaveText("The Invented Ledger");
  await expect(page.getByTestId("where")).toContainText("1 of 1");
  await button(page, "Pause").click();
  await checkScreen(page, "two reports");

  // The evening report.
  await choice.getByRole("link", { name: "Evening" }).click();
  await expect(page).toHaveURL(new RegExp(`/listen\\?report=${EVENING}$`));
  await expect(choice.getByRole("link", { name: "Evening" })).toHaveAttribute("aria-current", "page");
  await expect(button(page, "Play")).toBeEnabled({ timeout: 30_000 });
  await play(page);
  await button(page, "Next newsletter").click();
  await expect(page.getByTestId("now-playing")).toHaveText("Harbor Notes");
  await expect(page.getByTestId("where")).toContainText("1 of 1");
});

test("with one report, there is no report choice (run 56)", async ({ page }) => {
  await open(page);
  await expect(page.getByRole("navigation", { name: "Reports" })).toHaveCount(0);
});

// Polish iteration 9 (review item 5): the waveform spans the player's full width on a
// desktop screen and on a phone, with thin bars, and never scrolls sideways.
for (const [label, viewport] of [
  ["desktop", { width: 1280, height: 800 }],
  ["phone", { width: 375, height: 812 }],
] as const) {
  test(`the waveform spans the player's width (${label})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await open(page);
    const wave = page.getByRole("progressbar", { name: "Briefing progress" });
    const span = await wave.evaluate((el) => {
      const box = el.getBoundingClientRect();
      const bars = [...el.children].map((b) => b.getBoundingClientRect());
      return {
        container: box.width,
        covered: bars[bars.length - 1].right - bars[0].left,
        widest: Math.max(...bars.map((b) => b.width)),
        pageScrolls: document.documentElement.scrollWidth > window.innerWidth,
      };
    });
    expect(span.covered / span.container, "share of the row the bars cover").toBeGreaterThanOrEqual(0.97);
    expect(span.widest, "bars stay thin").toBeLessThanOrEqual(6);
    expect(span.pageScrolls).toBe(false);
  });
}

// The first sentence plays by itself after the tap (Thalia's iPhone log, 2026-12-02:
// "PLAYBACK BLOCKED: AbortError" on the first sentence of /spike/voice, which then needed the
// fallback player). The page must unlock its audio element inside the tap, before any
// rendering, and nothing may pause the first sentence afterwards.
//
// Headless Chromium allows more than iOS Safari, so an init script makes play() follow
// iOS's rule: a play() outside a tap is refused unless that element was played during an
// earlier tap. The "tap" lasts only for the task of the click (stricter than iOS).
// Rendering uses the stand-in renderer (IMPARTLY_E2E_FAKE_RENDER=1), 0.4 s per sentence,
// so the first sentence is ready well after the tap's task has ended.

import { expect, test, type Page } from "@playwright/test";
import { E2E_USER } from "./e2e-user.mjs";
import { signIn } from "./sign-in";

const FAKE_SUPABASE = `http://127.0.0.1:${process.env.FAKE_AUTH_PORT ?? 54329}`;
const LEDGER = "11111111-1111-4111-8111-1111111111a1";
const NEWSLETTER = "22222222-2222-4222-8222-2222222222a1";

async function seedBriefing(page: Page) {
  expect((await page.request.post(`${FAKE_SUPABASE}/__e2e/reset`)).ok()).toBe(true);
  const login = await page.request.post(`${FAKE_SUPABASE}/auth/v1/token?grant_type=password`, { data: E2E_USER });
  expect(login.ok()).toBe(true);
  const userId = (await login.json()).user.id as string;
  const r = await page.request.post(`${FAKE_SUPABASE}/__e2e/seed-briefing`, {
    data: {
      user_id: userId,
      feeds: [{ id: LEDGER, title: "The Invented Ledger", feed_url: "https://ledger.invented.example/rss" }],
      newsletters: [
        { id: NEWSLETTER, feed_id: LEDGER, subject: "Larkspur Robotics raises a round", received_at: new Date(Date.now() - 3_600_000).toISOString() },
      ],
      summaries: [{ newsletter_id: NEWSLETTER, summary_text: "Larkspur Robotics raised 40 million dollars. Fernhill Capital led it." }],
    },
  });
  expect(r.ok()).toBe(true);
}

function iosAutoplayRule() {
  let tap = false;
  for (const type of ["pointerdown", "pointerup", "click", "touchend", "keydown", "keyup"]) {
    window.addEventListener(
      type,
      () => {
        tap = true;
        setTimeout(() => {
          tap = false;
        }, 0);
      },
      true,
    );
  }
  const allowed = new WeakSet<HTMLMediaElement>();
  const log: string[] = [];
  (window as unknown as { __autoplay: string[] }).__autoplay = log;
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
    if (tap) allowed.add(this);
    if (!allowed.has(this)) {
      log.push("refused: play() outside a tap on an element never played in one");
      return Promise.reject(new DOMException("The request is not allowed by the user agent", "NotAllowedError"));
    }
    const result = play.call(this);
    result.catch((error: DOMException) => log.push(`play() rejected: ${error.name}`));
    return result;
  };
}

test("/spike/voice: the first sentence plays by itself after the tap, without the fallback player", async ({ page }) => {
  await page.addInitScript(iosAutoplayRule);
  await signIn(page, "/spike/voice?renderer=stand-in");
  await page.getByRole("button", { name: "Render the sample briefing" }).click();

  const log = page.locator("pre");
  await expect(log).toContainText("PATH: stand-in");
  await expect(log).toContainText("FIRST SENTENCE ready", { timeout: 20_000 });
  // The page's own player (not the "Listen again" one) is playing the first sentence.
  const player = page.locator("audio:not([controls])");
  await expect
    .poll(async () => player.evaluate((a: HTMLAudioElement) => ({ playing: !a.paused, t: a.currentTime > 0, blob: a.src.startsWith("blob:") })), {
      timeout: 10_000,
    })
    .toEqual({ playing: true, t: true, blob: true });
  await expect(log).not.toContainText("PLAYBACK BLOCKED");
  // Sentences keep following each other by themselves.
  await expect(log).toContainText("DONE", { timeout: 30_000 });
  await expect(log).not.toContainText("PLAYBACK BLOCKED");
  const autoplay = await page.evaluate(() => (window as unknown as { __autoplay: string[] }).__autoplay);
  expect(autoplay).toEqual([]);
});

test("/listen: Play starts the briefing inside the tap under the same rule", async ({ page }) => {
  await page.addInitScript(iosAutoplayRule);
  await seedBriefing(page);
  await signIn(page, "/listen");
  const play = page.getByRole("button", { name: "Play", exact: true });
  await expect(play).toBeEnabled({ timeout: 30_000 });
  await play.click();
  await expect(page.getByTestId("player-status")).toHaveText("Playing");
  const audio = page.getByTestId("briefing-audio");
  await expect.poll(async () => audio.evaluate((a: HTMLAudioElement) => !a.paused && a.currentTime > 0), { timeout: 10_000 }).toBe(true);
  // The cues were unlocked in the same tap, so the Ask cue can sound later.
  const autoplay = await page.evaluate(() => (window as unknown as { __autoplay: string[] }).__autoplay);
  expect(autoplay).toEqual([]);
});

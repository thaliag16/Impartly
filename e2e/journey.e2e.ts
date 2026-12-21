// The screens flow into each other (polish iteration 1; Thalia, 2026-12-21: "make sure the
// screens also seamlessly go together so if i click on my newsletters and click continue it
// go to listen").
//
// 1. Pick a newsletter, press Continue: Listen opens straight away (not after the pull), and
//    Listen gets the briefing ready itself. With nothing to play it shows that plainly, never
//    a player over an empty briefing.
// 2. No signed-in screen is a dead end: each one links back home.
import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./sign-in";

const FAKE_SUPABASE = `http://127.0.0.1:${Number(process.env.FAKE_AUTH_PORT ?? 54329)}`;

async function resetFake(page: Page) {
  const r = await page.request.post(`${FAKE_SUPABASE}/__e2e/reset`);
  expect(r.ok()).toBe(true);
}

test.beforeEach(async ({ page }) => {
  await resetFake(page);
});

test("pick a newsletter, Continue, and Listen opens at once and gets the briefing ready", async ({ page }) => {
  await signIn(page, "/newsletters");
  await page.getByLabel("Name or website").fill("strictly");
  await page.getByRole("list", { name: "Catalog matches" }).getByRole("button", { name: "Check StrictlyVC" }).click();
  await page.getByTestId("add").click();
  await expect(page.getByTestId("picker-done")).toHaveText("Added StrictlyVC.");

  const next = page.getByRole("button", { name: "Continue to Listen" });
  await expect(next).toBeEnabled();
  const pressed = Date.now();
  await next.click();
  // Listen opens without waiting for the pull (which can take up to a minute for real).
  await page.waitForURL(/\/listen(\?|$)/, { timeout: 5_000 });
  expect(Date.now() - pressed, "ms from Continue to Listen").toBeLessThan(1_500);

  // Listen does the pull itself, says so, then says plainly that there is nothing new
  // (the UI tests' stand-in pull finds nothing).
  const offer = page.getByTestId("empty-offer");
  await expect(offer.getByRole("status")).toHaveText("Nothing new to fetch yet. Your next briefing comes at your delivery time.", {
    timeout: 30_000,
  });
  // No player over an empty briefing: no Play, no Ask, no waveform.
  await expect(page.getByRole("button", { name: "Play" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Ask/ })).toHaveCount(0);
  // And a way back.
  await expect(page.locator('main a[href="/"]').first()).toBeVisible();
});

for (const path of ["/newsletters", "/listen", "/reports", "/settings", "/settings/listening", "/mail"]) {
  test(`${path} links back home`, async ({ page }) => {
    await signIn(page, path);
    await expect(page).toHaveURL(new RegExp(`${path.replace(/\//g, "\\/")}(\\?|$)`));
    const home = page.locator('main a[href="/"]');
    await expect(home.first()).toBeVisible();
    await home.first().click();
    await expect(page).toHaveURL(/\/$/);
  });
}

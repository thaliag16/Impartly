// The look holds on every screen (polish iteration 2; GOAL.md 1a).
//
// 1. Sign-in, the first screen anyone sees, uses the pixel system: the wordmark, themed
//    inputs (3px mocha borders) and one watermelon Sign in.
// 2. Silkscreen is for labels and times only: no run of text longer than a short label
//    (40 characters) is set in it. Anything read for more than a line is DM Sans.
// 3. Home leads to the product, not to developer tools: no link to the audio test.
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { E2E_USER } from "./e2e-user.mjs";
import { signIn } from "./sign-in";

const FAKE_SUPABASE = `http://127.0.0.1:${Number(process.env.FAKE_AUTH_PORT ?? 54329)}`;
const WATERMELON_RGB = "rgb(238, 106, 130)";
const MOCHA_INK_RGB = "rgb(58, 49, 37)";
const LABEL_MAX = 40;

async function seedOneFeed(page: Page) {
  expect((await page.request.post(`${FAKE_SUPABASE}/__e2e/reset`)).ok()).toBe(true);
  const login = await page.request.post(`${FAKE_SUPABASE}/auth/v1/token?grant_type=password`, {
    data: { email: E2E_USER.email, password: E2E_USER.password },
  });
  const userId = (await login.json()).user.id as string;
  const r = await page.request.post(`${FAKE_SUPABASE}/__e2e/seed-briefing`, {
    data: {
      user_id: userId,
      feeds: [{ id: "11111111-1111-4111-8111-111111111111", title: "The Invented Ledger", feed_url: "https://ledger.invented.example/rss" }],
      newsletters: [],
      summaries: [],
    },
  });
  expect(r.ok()).toBe(true);
}

/** Visible text runs longer than a label that render in Silkscreen. */
async function longSilkscreen(page: Page): Promise<string[]> {
  return page.locator("body").evaluate((body, max) => {
    const out: string[] = [];
    const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement;
      const text = (n.textContent ?? "").trim();
      if (!el || text.length <= max || el.offsetParent === null) continue;
      if (getComputedStyle(el).fontFamily.startsWith("Silkscreen")) out.push(text);
    }
    return out;
  }, LABEL_MAX);
}

test("sign-in uses the pixel system: wordmark, themed inputs, one watermelon Sign in", async ({ page }) => {
  await page.goto("/login");
  await expect(page.locator("main .px-wordmark")).toHaveText("impartly");
  for (const name of ["Email", "Password"]) {
    const input = page.getByLabel(name);
    await expect(input).toHaveCSS("border-top-width", "3px");
    await expect(input).toHaveCSS("border-top-color", MOCHA_INK_RGB);
    expect((await input.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
  const submit = page.getByRole("button", { name: "Sign in" });
  await expect(submit).toHaveCSS("background-color", WATERMELON_RGB);
  expect((await submit.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  const axe = await new AxeBuilder({ page }).include("main").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(axe.violations.map((v) => v.id)).toEqual([]);
  expect(await longSilkscreen(page)).toEqual([]);
});

test("a wrong password shows the error in the themed alert", async ({ page }) => {
  await page.goto("/login?error=invalid");
  const alert = page.getByTestId("login-error");
  await expect(alert).toHaveText("That email and password did not match an account.");
  await expect(alert).toHaveClass(/px-alert/);
});

for (const path of ["/", "/newsletters", "/reports", "/settings", "/settings/listening", "/listen", "/mail"]) {
  test(`${path}: Silkscreen only for labels and times`, async ({ page }) => {
    await seedOneFeed(page);
    await signIn(page, path);
    await expect(page.locator("main").first()).toBeVisible();
    expect(await longSilkscreen(page)).toEqual([]);
  });
}

test("home links to the product, not to the audio test", async ({ page }) => {
  await seedOneFeed(page);
  await signIn(page, "/");
  await expect(page.locator('main a[href="/spike"]')).toHaveCount(0);
});

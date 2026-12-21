// Run 46: home leads to the next step (Thalia: "make sure the app is intuitive and simple to
// follow"). With no newsletters, the one main action is "Pick newsletters"; with some on,
// it is "Listen to your briefing". Three numbered steps say how Impartly works.

import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { E2E_USER } from "./e2e-user.mjs";
import { signIn } from "./sign-in";

const FAKE_SUPABASE = `http://127.0.0.1:${Number(process.env.FAKE_AUTH_PORT ?? 54329)}`;
const WATERMELON_RGB = "rgb(238, 106, 130)";

async function seed(page: Page, feeds: { id: string; title: string; feed_url: string }[], briefing: Record<string, unknown> = {}) {
  expect((await page.request.post(`${FAKE_SUPABASE}/__e2e/reset`)).ok()).toBe(true);
  const login = await page.request.post(`${FAKE_SUPABASE}/auth/v1/token?grant_type=password`, {
    data: { email: E2E_USER.email, password: E2E_USER.password },
  });
  const userId = (await login.json()).user.id as string;
  const r = await page.request.post(`${FAKE_SUPABASE}/__e2e/seed-briefing`, {
    data: { user_id: userId, feeds, newsletters: [], summaries: [], ...briefing },
  });
  expect(r.ok()).toBe(true);
}

async function checkScreen(page: Page, label: string) {
  const axe = await new AxeBuilder({ page }).include("main").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(axe.violations.map((v) => v.id), `${label}: axe`).toEqual([]);
  const watermelon = await page.locator("body").evaluate(
    (body, rgb) => [...body.querySelectorAll("*")].filter((el) => (el as HTMLElement).offsetParent !== null && getComputedStyle(el).backgroundColor === rgb).length,
    WATERMELON_RGB,
  );
  expect(watermelon, `${label}: watermelon controls`).toBe(1);
}

test("with no newsletters, home starts you at step 1: Pick newsletters", async ({ page }) => {
  await seed(page, []);
  await signIn(page, "/");
  const steps = page.getByRole("list", { name: "How it works" });
  await expect(steps.getByRole("listitem")).toHaveCount(3);
  await expect(steps.getByRole("listitem").nth(0)).toContainText("Pick newsletters");
  await expect(steps.getByRole("listitem").nth(0)).toContainText("Start here");
  const main = page.getByTestId("home-main");
  await expect(main).toHaveText("Pick newsletters");
  await expect(main).toHaveCSS("background-color", WATERMELON_RGB);
  await checkScreen(page, "home, nothing picked");
  await main.click();
  await expect(page).toHaveURL(/\/newsletters$/);
});

test("with newsletters on, home's main action is Listen to your briefing", async ({ page }) => {
  await seed(page, [
    { id: "11111111-1111-4111-8111-111111111111", title: "The Invented Ledger", feed_url: "https://ledger.invented.example/rss" },
    { id: "22222222-2222-4222-8222-222222222222", title: "Harbor Notes", feed_url: "https://harbor.invented.example/rss" },
  ]);
  await signIn(page, "/");
  const steps = page.getByRole("list", { name: "How it works" });
  await expect(steps.getByRole("listitem").nth(0)).toContainText("2 newsletters on");
  const main = page.getByTestId("home-main");
  await expect(main).toHaveText("Listen to your briefing");
  await expect(main).toHaveCSS("background-color", WATERMELON_RGB);
  await checkScreen(page, "home, newsletters on");
  await expect(page.getByRole("link", { name: "Change newsletters" })).toHaveAttribute("href", "/newsletters");
  await main.click();
  await expect(page).toHaveURL(/\/listen$/);
});

test("with a briefing ready, home shows it the way the mockup does: length, what's in it, one Play (polish iteration 8)", async ({ page }) => {
  const LEDGER = "11111111-1111-4111-8111-111111111111";
  const HARBOR = "22222222-2222-4222-8222-222222222222";
  const now = Date.now();
  await seed(
    page,
    [
      { id: LEDGER, title: "The Invented Ledger", feed_url: "https://ledger.invented.example/rss" },
      { id: HARBOR, title: "Harbor Notes", feed_url: "https://harbor.invented.example/rss" },
    ],
    {
      newsletters: [
        { id: "aaaaaaaa-0000-4000-8000-000000000001", feed_id: LEDGER, subject: "Larkspur raises", received_at: new Date(now - 3_600_000).toISOString() },
        { id: "aaaaaaaa-0000-4000-8000-000000000002", feed_id: HARBOR, subject: "Ferry changes", received_at: new Date(now - 7_200_000).toISOString() },
      ],
      summaries: [
        { newsletter_id: "aaaaaaaa-0000-4000-8000-000000000001", summary_text: "Larkspur Robotics raised 40 million dollars. Fernhill Capital led it." },
        { newsletter_id: "aaaaaaaa-0000-4000-8000-000000000002", summary_text: "The harbor ferry adds two evening trips. Fares stay the same." },
      ],
    },
  );
  await signIn(page, "/");
  const card = page.getByRole("region", { name: "Today's briefing" });
  await expect(card).toBeVisible();
  await expect(card).toContainText(/About \d+ min/);
  // When it was ready, in the listener's zone (fresh-eyes review 2, critique 8).
  await expect(card.getByTestId("today-ready")).toHaveText(/^Ready (?:[A-Z][a-z]{2} )?\d{1,2}:\d{2} [AP]M$/);
  await expect(card).toContainText("2 newsletters · voice: Heart · 1.00x");
  const play = card.getByRole("link", { name: "Listen to your briefing" });
  await expect(play).toHaveAttribute("href", "/listen");
  await expect(play).toHaveCSS("background-color", WATERMELON_RGB);
  const mix = page.getByRole("list", { name: "In today's mix" });
  await expect(mix.getByRole("listitem")).toHaveCount(2);
  await expect(mix.getByRole("listitem").nth(0)).toContainText("The Invented Ledger");
  await expect(mix.getByRole("listitem").nth(0)).toContainText(/\d+ min/i);
  await expect(mix.getByRole("listitem").nth(1)).toContainText("Harbor Notes");
  // Onboarding steps are for before the first briefing.
  await expect(page.getByRole("list", { name: "How it works" })).toHaveCount(0);
  await checkScreen(page, "home, briefing ready");
  await play.click();
  await expect(page).toHaveURL(/\/listen$/);
});

test("with two reports, home lists each one to listen to, and links to Reports (run 58)", async ({ page }) => {
  expect((await page.request.post(`${FAKE_SUPABASE}/__e2e/reset`)).ok()).toBe(true);
  const login = await page.request.post(`${FAKE_SUPABASE}/auth/v1/token?grant_type=password`, {
    data: { email: E2E_USER.email, password: E2E_USER.password },
  });
  const userId = (await login.json()).user.id as string;
  const LEDGER = "55555555-5555-4555-8555-555555555555";
  const HARBOR = "66666666-6666-4666-8666-666666666666";
  const EVENING = "44444444-4444-4444-8444-444444444444";
  const r = await page.request.post(`${FAKE_SUPABASE}/__e2e/seed-briefing`, {
    data: {
      user_id: userId,
      tier: "paid",
      feeds: [
        { id: LEDGER, title: "The Invented Ledger", feed_url: "https://ledger.invented.example/rss" },
        { id: HARBOR, title: "Harbor Notes", feed_url: "https://harbor.invented.example/rss" },
      ],
      reports: [
        { id: "33333333-3333-4333-8333-333333333333", name: "My briefing", created_at: "2026-12-01T00:00:00Z", feed_ids: [LEDGER] },
        { id: EVENING, name: "Evening", delivery_time: "18:00:00", created_at: "2026-12-02T00:00:00Z", feed_ids: [HARBOR] },
      ],
    },
  });
  expect(r.ok()).toBe(true);
  await signIn(page);
  const list = page.getByRole("list", { name: "Your reports" });
  await expect(list.getByRole("listitem")).toHaveCount(2);
  await expect(list.getByRole("link", { name: "Listen to My briefing, 7:00 AM" })).toHaveAttribute("href", "/listen?report=33333333-3333-4333-8333-333333333333");
  await expect(list.getByRole("link", { name: "Listen to Evening, 6:00 PM" })).toHaveAttribute("href", `/listen?report=${EVENING}`);
  await expect(page.getByRole("link", { name: "Reports" })).toHaveAttribute("href", "/reports");
  await checkScreen(page, "two reports");
  await list.getByRole("link", { name: "Listen to Evening, 6:00 PM" }).click();
  await expect(page).toHaveURL(new RegExp(`/listen\\?report=${EVENING}$`));
});

test("with one report, home has no report list but still links to Reports (run 58)", async ({ page }) => {
  await seed(page, [{ id: "55555555-5555-4555-8555-555555555555", title: "The Invented Ledger", feed_url: "https://ledger.invented.example/rss" }]);
  await signIn(page);
  await expect(page.getByRole("list", { name: "Your reports" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Reports" })).toHaveAttribute("href", "/reports");
});

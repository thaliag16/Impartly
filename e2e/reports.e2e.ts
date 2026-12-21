// Run 57: the /reports screen in a real browser, against the production build with the fake
// Supabase (e2e/fake-auth-server.mjs). Paid: rename a report, move its time, pick its
// newsletters, add a report and delete it; the first report cannot be deleted. Free: one
// report, no "New report", and the 3-newsletter limit. Every state: axe-core (WCAG 2.1 A
// and AA), 44px targets and at most one watermelon control. The SQL behind it is tested on
// real Postgres in tests/db/reports-manage.test.ts.

import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { E2E_USER } from "./e2e-user.mjs";
import { signIn } from "./sign-in";

const FAKE_SUPABASE = `http://127.0.0.1:${Number(process.env.FAKE_AUTH_PORT ?? 54329)}`;
const WATERMELON_RGB = "rgb(238, 106, 130)";

const MORNING = "33333333-3333-4333-8333-333333333333";
const EVENING = "44444444-4444-4444-8444-444444444444";
const LEDGER = "55555555-5555-4555-8555-555555555555";
const HARBOR = "66666666-6666-4666-8666-666666666666";
const DIGEST = "77777777-7777-4777-8777-777777777777";
const QUARTER = "88888888-8888-4888-8888-888888888888";

const FEEDS = [
  { id: LEDGER, title: "The Invented Ledger", feed_url: "https://ledger.invented.example/rss", created_at: "2026-12-01T00:00:00Z" },
  { id: HARBOR, title: "Harbor Notes", feed_url: "https://harbor.invented.example/rss", created_at: "2026-12-01T00:00:01Z" },
  { id: DIGEST, title: "Digest Weekly", feed_url: "https://digest.invented.example/rss", created_at: "2026-12-01T00:00:02Z" },
];

async function seed(page: Page, body: Record<string, unknown>) {
  expect((await page.request.post(`${FAKE_SUPABASE}/__e2e/reset`)).ok()).toBe(true);
  const login = await page.request.post(`${FAKE_SUPABASE}/auth/v1/token?grant_type=password`, {
    data: { email: E2E_USER.email, password: E2E_USER.password },
  });
  const userId = (await login.json()).user.id as string;
  const r = await page.request.post(`${FAKE_SUPABASE}/__e2e/seed-briefing`, { data: { user_id: userId, ...body } });
  expect(r.ok()).toBe(true);
}

async function fakeState(page: Page) {
  return (await (await page.request.get(`${FAKE_SUPABASE}/__e2e/state`)).json()) as {
    feeds: { id: string; included: boolean }[];
    reports: { id: string; name: string; delivery_time: string; timezone: string }[];
    reportFeeds: { report_id: string; feed_id: string }[];
  };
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
      .filter((el) => !(el instanceof HTMLInputElement && el.type === "checkbox"))
      .map((el) => ({ el, r: el.getBoundingClientRect() }))
      .filter(({ r }) => r.width < 44 || r.height < 44)
      .map(({ el, r }) => `${el.tagName} "${el.textContent?.trim()}" ${Math.round(r.width)}x${Math.round(r.height)}`),
  );
  expect(small, `${label}: touch targets under 44px`).toEqual([]);
  // Each newsletter's checkbox sits in a label at least 44px tall.
  const smallChoices = await page.locator("main label:has(input[type=checkbox])").evaluateAll((labels) =>
    labels.map((l) => l.getBoundingClientRect()).filter((r) => r.height < 44).length,
  );
  expect(smallChoices, `${label}: newsletter choices under 44px`).toBe(0);
  const watermelon = await page.locator("body").evaluate(
    (body, rgb) =>
      [...body.querySelectorAll("*")].filter((el) => (el as HTMLElement).offsetParent !== null && getComputedStyle(el).backgroundColor === rgb).length,
    WATERMELON_RGB,
  );
  expect(watermelon, `${label}: watermelon controls`).toBeLessThanOrEqual(1);
}

const card = (page: Page, name: string) => page.getByRole("form", { name: `Report: ${name}` });

test("paid: rename a report, move its time, pick its newsletters, add one and delete it", async ({ page }) => {
  await seed(page, {
    tier: "paid",
    feeds: FEEDS,
    reports: [
      { id: MORNING, name: "My briefing", created_at: "2026-12-01T00:00:00Z", feed_ids: [LEDGER, DIGEST] },
      { id: EVENING, name: "Evening", delivery_time: "18:00:00", created_at: "2026-12-02T00:00:00Z", feed_ids: [HARBOR] },
    ],
  });
  await signIn(page, "/settings");
  await page.getByRole("link", { name: "Reports" }).click();
  await expect(page).toHaveURL(/\/reports$/);
  await expect(page.getByRole("heading", { level: 1, name: "Reports" })).toBeVisible();
  await expect(card(page, "My briefing")).toBeVisible();
  await expect(card(page, "Evening")).toBeVisible();
  // The first report has no Delete; it is the one the settings screen sets.
  await expect(card(page, "My briefing").getByRole("button", { name: "Delete" })).toHaveCount(0);
  await checkScreen(page, "paid, two reports");

  // Rename the evening report, move it to 9:30 PM in Tokyo, and add the Ledger to it.
  const evening = card(page, "Evening");
  await evening.getByLabel("Name").fill("Night owl");
  await evening.getByLabel("Delivery time").selectOption("21:30");
  await evening.getByLabel("Time zone").selectOption("Asia/Tokyo");
  await evening.getByRole("checkbox", { name: "The Invented Ledger" }).check();
  await evening.getByRole("button", { name: "Save" }).click();
  await expect(card(page, "Night owl").getByRole("status")).toHaveText("Saved.");

  let state = await fakeState(page);
  const saved = state.reports.find((r) => r.id === EVENING);
  expect([saved?.name, saved?.delivery_time, saved?.timezone]).toEqual(["Night owl", "21:30:00", "Asia/Tokyo"]);
  expect(state.reportFeeds.filter((x) => x.report_id === EVENING).map((x) => x.feed_id).sort()).toEqual([LEDGER, HARBOR].sort());

  // Unticking Digest from the first report leaves it in no report: it is switched off.
  const first = card(page, "My briefing");
  await first.getByRole("checkbox", { name: "Digest Weekly" }).uncheck();
  await first.getByRole("button", { name: "Save" }).click();
  await expect(first.getByRole("status")).toHaveText("Saved.");
  state = await fakeState(page);
  expect(state.feeds.find((f) => f.id === DIGEST)?.included).toBe(false);

  // It all survives a reload.
  await page.reload();
  await expect(card(page, "Night owl").getByLabel("Delivery time")).toHaveValue("21:30");
  await expect(card(page, "Night owl").getByRole("checkbox", { name: "The Invented Ledger" })).toBeChecked();

  // A new report, then delete it.
  const create = page.getByRole("form", { name: "New report" });
  await create.getByLabel("Name").fill("Lunch");
  await create.getByLabel("Delivery time").selectOption("12:30");
  await create.getByRole("button", { name: "Add report" }).click();
  await expect(card(page, "Lunch")).toBeVisible();
  await checkScreen(page, "paid, three reports");
  await card(page, "Lunch").getByRole("button", { name: "Delete" }).click();
  await expect(card(page, "Lunch")).toHaveCount(0);
  state = await fakeState(page);
  expect(state.reports.map((r) => r.name)).toEqual(["My briefing", "Night owl"]);
});

test("free: one report, no new report, and at most 3 newsletters", async ({ page }) => {
  await seed(page, {
    feeds: [
      ...FEEDS,
      { id: QUARTER, title: "Quarterly Invented", feed_url: "https://quarter.invented.example/rss", included: false, created_at: "2026-12-01T00:00:03Z" },
    ],
    reports: [{ id: MORNING, name: "My briefing", created_at: "2026-12-01T00:00:00Z", feed_ids: [LEDGER, HARBOR, DIGEST] }],
  });
  await signIn(page, "/reports");
  await expect(page.getByTestId("plan-line")).toHaveText("Free plan: one report with up to 3 newsletters.");
  await expect(page.getByRole("form", { name: "New report" })).toHaveCount(0);
  await checkScreen(page, "free");

  const first = card(page, "My briefing");
  await first.getByRole("checkbox", { name: "Quarterly Invented" }).check();
  await first.getByRole("button", { name: "Save" }).click();
  await expect(first.getByRole("status")).toHaveText("The free plan includes up to 3 newsletters. Untick one to add another.");
  expect((await fakeState(page)).feeds.find((f) => f.id === QUARTER)?.included).toBe(false);

  // Swapping one for another is fine.
  await first.getByRole("checkbox", { name: "Digest Weekly" }).uncheck();
  await first.getByRole("button", { name: "Save" }).click();
  await expect(first.getByRole("status")).toHaveText("Saved.");
  const state = await fakeState(page);
  expect(state.feeds.find((f) => f.id === QUARTER)?.included).toBe(true);
  expect(state.feeds.find((f) => f.id === DIGEST)?.included).toBe(false);
});

test("signed out, /reports goes to sign in", async ({ page }) => {
  await page.goto("/reports");
  await expect(page).toHaveURL(/\/login\?next=%2Freports$/);
});

// Polish (fresh-eyes review 2, critique 9): a new account has no report until its first
// newsletter is picked (private.ensure_report runs then). Reports says so and leads to
// Newsletters, instead of a plan line and nothing to do.
test("with no report yet, Reports says how one starts and leads to Newsletters", async ({ page }) => {
  expect((await page.request.post(`${FAKE_SUPABASE}/__e2e/reset`)).ok()).toBe(true);
  await signIn(page, "/reports");
  await expect(page.getByTestId("reports-empty")).toContainText("No report yet");
  const next = page.getByRole("link", { name: "Pick newsletters" });
  await expect(next).toHaveAttribute("href", "/newsletters");
  await checkScreen(page, "reports, none yet");
  await next.click();
  await expect(page).toHaveURL(/\/newsletters$/);
});

// The newsletter picker in a real browser, against the production build with a fake
// Supabase (Auth and REST, e2e/fake-auth-server.mjs) and a fake internet under the real
// fetcher (lib/feeds/e2e-fake-web.ts). Nothing leaves the machine.
//
// Covers: the empty state's catalog picks; search → check → add → switch off → remove;
// pasting a domain; a site with no feed offered as a public archive; keyboard-only use; a catalog entry marked unavailable; the error states (not in the catalog, robots.txt,
// a private address, a site refusing, rate-limited); and on every screen state, axe-core
// (WCAG 2.1 A/AA), 44px targets and at most one watermelon control.

import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { E2E_USER } from "./e2e-user.mjs";
import { signIn } from "./sign-in";

const FAKE_SUPABASE = `http://127.0.0.1:${Number(process.env.FAKE_AUTH_PORT ?? 54329)}`;
const WATERMELON_RGB = "rgb(238, 106, 130)";

async function resetFake(page: Page) {
  const r = await page.request.post(`${FAKE_SUPABASE}/__e2e/reset`);
  expect(r.ok()).toBe(true);
}

async function storedFeeds(page: Page): Promise<{ feed_url: string; feed_format: string; title: string; included: boolean; catalog_id: string | null }[]> {
  return (await (await page.request.get(`${FAKE_SUPABASE}/__e2e/state`)).json()).feeds;
}

/** axe-core (WCAG 2.0/2.1 A and AA), 44px targets and the one-watermelon rule. */
async function checkScreen(page: Page, label: string) {
  const axe = await new AxeBuilder({ page }).include("main").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(
    axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`),
    `${label}: axe violations`,
  ).toEqual([]);

  const small = await page.locator("main").evaluate((main) =>
    [...main.querySelectorAll("button, a[href], input, [role=switch]")]
      .filter((el) => (el as HTMLElement).offsetParent !== null)
      .map((el) => ({ el, r: el.getBoundingClientRect() }))
      .filter(({ r }) => r.width < 44 || r.height < 44)
      .map(({ el, r }) => `${el.tagName} "${el.textContent?.trim()}" ${Math.round(r.width)}x${Math.round(r.height)}`),
  );
  expect(small, `${label}: touch targets under 44px`).toEqual([]);

  const watermelon = await page.locator("body").evaluate(
    (body, rgb) =>
      [...body.querySelectorAll("*")].filter((el) => (el as HTMLElement).offsetParent !== null && getComputedStyle(el).backgroundColor === rgb).length,
    WATERMELON_RGB,
  );
  expect(watermelon, `${label}: watermelon controls`).toBeLessThanOrEqual(1);
}

test.beforeEach(async ({ page }) => {
  await resetFake(page);
  await signIn(page, "/newsletters");
  await expect(page).toHaveURL(/\/newsletters$/);
});

test("the empty state suggests catalog picks, including TechCrunch, StrictlyVC and Morning Brew", async ({ page }) => {
  await expect(page.getByRole("heading", { level: 1, name: "Newsletters" })).toBeVisible();
  const picks = page.getByRole("list", { name: "Suggested newsletters" });
  for (const name of ["TechCrunch", "StrictlyVC", "Morning Brew"]) {
    await expect(picks.getByRole("button", { name: `Check ${name}` })).toBeVisible();
  }
  // The theme is applied: square corners, 3px mocha borders, self-hosted fonts.
  const card = page.getByTestId("empty-state");
  await expect(card).toHaveCSS("border-top-width", "3px");
  await expect(card).toHaveCSS("border-top-left-radius", "0px");
  await expect(page.getByRole("heading", { level: 1 })).toHaveCSS("font-family", /Pixelify Sans/);
  expect(await page.evaluate(() => document.fonts.check('16px "DM Sans"'))).toBe(true);
  // Exactly one main action on this screen: Find.
  await expect(page.getByTestId("find")).toHaveCSS("background-color", WATERMELON_RGB);
  await checkScreen(page, "empty state");
});

test("search → check → add → switch off → remove, and the list survives a reload", async ({ page }) => {
  await page.getByLabel("Name or website").fill("strictly");
  const matches = page.getByRole("list", { name: "Catalog matches" });
  await expect(matches.getByText("StrictlyVC", { exact: true })).toBeVisible();
  await checkScreen(page, "catalog matches");
  await matches.getByRole("button", { name: "Check StrictlyVC" }).click();

  const preview = page.getByTestId("preview");
  await expect(preview.getByRole("heading", { name: "StrictlyVC" })).toBeVisible();
  await expect(preview.getByText("newsletter.strictlyvc.com", { exact: true })).toBeVisible();
  // StrictlyVC is a beehiiv publication with no feed: its /archive page, dated by its sitemap.
  await expect(page.getByTestId("preview-kind")).toHaveText("No feed. Found a public archive");
  await expect(page.getByTestId("preview-last-issue")).toHaveText("Nov 20, 2026");
  // While a new feed is shown, Add is the one main action and Find steps back.
  await expect(page.getByTestId("add")).toHaveCSS("background-color", WATERMELON_RGB);
  await expect(page.getByTestId("find")).not.toHaveCSS("background-color", WATERMELON_RGB);
  await checkScreen(page, "preview");
  expect(await storedFeeds(page)).toEqual([]); // previewing stores nothing

  await page.getByTestId("add").click();
  await expect(page.getByTestId("picker-done")).toHaveText("Added StrictlyVC.");
  const row = page.getByTestId("feed-row").filter({ hasText: "StrictlyVC" });
  await expect(row).toBeVisible();
  const stored = await storedFeeds(page);
  expect(stored).toHaveLength(1);
  // The stored URL is the one the server found (the catalog's archive page, checked live), not user input.
  expect(stored[0]).toMatchObject({ feed_url: "https://newsletter.strictlyvc.com/archive", feed_format: "archive", title: "StrictlyVC", catalog_id: "strictlyvc", included: true });

  const toggle = row.getByRole("switch", { name: "Include StrictlyVC in briefings" });
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await checkScreen(page, "list");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await expect(page.getByTestId("picker-done")).toHaveText("StrictlyVC is off.");

  await page.reload();
  await expect(page.getByRole("switch", { name: "Include StrictlyVC in briefings" })).toHaveAttribute("aria-checked", "false");
  expect((await storedFeeds(page))[0].included).toBe(false);

  await page.getByRole("button", { name: "Remove StrictlyVC" }).click();
  await expect(page.getByRole("group", { name: "Remove StrictlyVC?" })).toBeVisible();
  await checkScreen(page, "confirm remove");
  await page.getByRole("button", { name: "Yes, remove" }).click();
  await expect(page.getByTestId("picker-done")).toHaveText("Removed StrictlyVC.");
  await expect(page.getByTestId("empty-state")).toBeVisible();
  expect(await storedFeeds(page)).toEqual([]);
});

test("a pasted domain finds the feed; adding the same newsletter again keeps one copy", async ({ page }) => {
  await page.getByLabel("Name or website").fill("techcrunch.com");
  await page.getByTestId("find").click();
  await expect(page.getByTestId("preview").getByRole("heading", { name: "TechCrunch" })).toBeVisible();
  await expect(page.getByTestId("preview-last-issue")).toHaveText("Nov 22, 2026");
  await page.getByTestId("add").click();
  await expect(page.getByTestId("picker-done")).toHaveText("Added TechCrunch.");

  // The same newsletter by its catalog name now shows as already added: no second Add.
  await page.getByLabel("Name or website").fill("TechCrunch");
  await page.getByTestId("find").click();
  await expect(page.getByTestId("preview").getByText("Already in your list.")).toBeVisible();
  await expect(page.getByTestId("add")).toHaveCount(0);
  await expect(page.getByTestId("find")).toHaveCSS("background-color", WATERMELON_RGB);
  expect(await storedFeeds(page)).toHaveLength(1);
});

test("a site with no feed offers its public archive: the preview lists the issues found, and Add stores the archive page", async ({ page }) => {
  await page.getByLabel("Name or website").fill("archive-only.example");
  await page.getByTestId("find").click();
  const preview = page.getByTestId("preview");
  await expect(preview.getByRole("heading", { name: "Invented Archive Weekly" })).toBeVisible();
  await expect(page.getByTestId("preview-kind")).toHaveText("No feed. Found a public archive");
  const issues = page.getByRole("list", { name: "Issues found" });
  await expect(issues.getByRole("listitem")).toHaveCount(2); // the off-site link is not an issue
  await expect(issues.getByText("Issue 42: Invented robots raise a round")).toBeVisible();
  await expect(page.getByTestId("preview-last-issue")).toHaveText("Nov 22, 2026");
  await expect(page.getByTestId("add")).toHaveCSS("background-color", WATERMELON_RGB);
  await checkScreen(page, "archive preview");
  expect(await storedFeeds(page)).toEqual([]);

  await page.getByTestId("add").click();
  await expect(page.getByTestId("picker-done")).toHaveText("Added Invented Archive Weekly.");
  const stored = await storedFeeds(page);
  expect(stored).toHaveLength(1);
  expect(stored[0]).toMatchObject({ feed_url: "https://archive-only.example/", feed_format: "archive", included: true });
  await expect(page.getByTestId("feed-row").filter({ hasText: "Invented Archive Weekly" })).toBeVisible();
  await checkScreen(page, "list with an archive");
});

test("works with the keyboard alone: type, Enter to find, Tab to Add, Space to switch", async ({ page }) => {
  await page.getByLabel("Name or website").focus();
  await page.keyboard.type("TechCrunch");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("preview").getByRole("heading", { name: "TechCrunch" })).toBeVisible();
  await expect(page.getByTestId("preview-last-issue")).toHaveText("Nov 22, 2026");
  await page.keyboard.press("Tab"); // Find
  await page.keyboard.press("Tab"); // Add TechCrunch
  await expect(page.getByTestId("add")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("picker-done")).toHaveText("Added TechCrunch.");
  await expect(page.getByLabel("Name or website")).toBeFocused();

  const toggle = page.getByRole("switch", { name: "Include TechCrunch in briefings" });
  await toggle.focus();
  await page.keyboard.press("Space");
  await expect(toggle).toHaveAttribute("aria-checked", "false");
});

test("error states: not in the catalog, robots.txt, a private address, a refusing site, rate-limited", async ({ page }) => {
  const input = page.getByLabel("Name or website");
  const error = page.getByTestId("picker-error");
  const cases: [string, RegExp][] = [
    ["Some Invented Weekly", /not in Impartly's catalog yet/],
    ["robots-blocked.example", /robots\.txt/],
    ["intranet.example", /not a public website/],
    ["refused.example", /refused the request/],
    ["no-feed.example", /No public feed was found/],
  ];
  for (const [query, message] of cases) {
    await input.fill(query);
    await page.getByTestId("find").click();
    await expect(error, query).toHaveText(message);
    await expect(error).toHaveAttribute("role", "alert");
    await expect(page.getByTestId("preview")).toHaveCount(0);
  }
  await checkScreen(page, "error");

  const r = await page.request.post(`${FAKE_SUPABASE}/__e2e/exhaust-rate-limit`);
  expect(r.ok()).toBe(true);
  await input.fill("TechCrunch");
  await page.getByTestId("find").click();
  await expect(error).toHaveText(/a lot of lookups/);
  expect(await storedFeeds(page)).toEqual([]);
});

test("Morning Brew says it is not readable on the web yet, with its note, without fetching or storing", async ({ page }) => {
  await page.getByLabel("Name or website").fill("Morning Brew");
  const matches = page.getByRole("list", { name: "Catalog matches" });
  await expect(matches.getByTestId("pick-unavailable")).toHaveText(/Not available: not readable on the web yet/);
  await matches.getByRole("button", { name: "Check Morning Brew" }).click();
  const error = page.getByTestId("picker-error");
  await expect(error).toHaveText(/forwarding is coming later/i);
  await expect(error).toHaveAttribute("role", "alert");
  await expect(page.getByTestId("preview")).toHaveCount(0);
  await checkScreen(page, "not on the web error");
  expect(await storedFeeds(page)).toEqual([]);
});

test("a catalog newsletter Impartly cannot read says so in the list and on Check, without fetching or storing", async ({ page }) => {
  await page.getByLabel("Name or website").fill("Pro Rata");
  const matches = page.getByRole("list", { name: "Catalog matches" });
  await expect(matches.getByText("Axios Pro Rata")).toBeVisible();
  await expect(matches.getByTestId("pick-unavailable")).toHaveText(/Not available: site refuses automated readers/);
  await checkScreen(page, "unavailable catalog match");
  await page.getByRole("button", { name: "Check Axios Pro Rata" }).click();
  const error = page.getByTestId("picker-error");
  await expect(error).toHaveText(/refuses automated readers, so Impartly can't fetch it/);
  await expect(error).toHaveAttribute("role", "alert");
  await expect(page.getByTestId("preview")).toHaveCount(0);
  await checkScreen(page, "unavailable error");
  expect(await storedFeeds(page)).toEqual([]);
});

test("after picking, Continue to Listen is the main action and opens Listen at once", async ({ page }) => {
  // No newsletters yet: no briefing button.
  await expect(page.getByTestId("brief-now")).toHaveCount(0);
  await page.getByLabel("Name or website").fill("strictly");
  await page.getByRole("list", { name: "Catalog matches" }).getByRole("button", { name: "Check StrictlyVC" }).click();
  await page.getByTestId("add").click();
  await expect(page.getByTestId("picker-done")).toHaveText("Added StrictlyVC.");

  // With a newsletter on and the search box empty, "Continue to Listen" is the one main action.
  const card = page.getByTestId("brief-now");
  await expect(card.getByRole("heading", { name: "Ready to listen?" })).toBeVisible();
  const button = page.getByTestId("brief-now-button");
  await expect(button).toHaveText("Continue to Listen");
  await expect(button).toHaveCSS("background-color", WATERMELON_RGB);
  await expect(page.getByTestId("find")).not.toHaveCSS("background-color", WATERMELON_RGB);
  await checkScreen(page, "ready to listen");
  // Typing a search hands the main action back to Find.
  await page.getByLabel("Name or website").fill("tech");
  await expect(page.getByTestId("find")).toHaveCSS("background-color", WATERMELON_RGB);
  await expect(button).not.toHaveCSS("background-color", WATERMELON_RGB);
  await page.getByLabel("Name or website").fill("");

  // Listen opens straight away and does the pull there (polish iteration 1; e2e/journey.e2e.ts
  // checks what Listen shows next).
  await button.click();
  await expect(page).toHaveURL(/\/listen\?prepare=1$/, { timeout: 5_000 });
});

async function seedFeeds(page: Page, feeds: { id: string; title: string; feed_url: string; included?: boolean }[], tier?: "free" | "paid") {
  const login = await page.request.post(`${FAKE_SUPABASE}/auth/v1/token?grant_type=password`, {
    data: { email: E2E_USER.email, password: E2E_USER.password },
  });
  const userId = (await login.json()).user.id as string;
  const r = await page.request.post(`${FAKE_SUPABASE}/__e2e/seed-briefing`, {
    data: { user_id: userId, feeds, newsletters: [], summaries: [], ...(tier ? { tier } : {}) },
  });
  expect(r.ok()).toBe(true);
}

const FOUR = [
  { id: "11111111-1111-4111-8111-111111111111", title: "The Invented Ledger", feed_url: "https://ledger.invented.example/rss" },
  { id: "22222222-2222-4222-8222-222222222222", title: "Harbor Notes", feed_url: "https://harbor.invented.example/rss" },
  { id: "33333333-3333-4333-8333-333333333333", title: "Kitchen Table", feed_url: "https://kitchen.invented.example/rss" },
  { id: "44444444-4444-4444-8444-444444444444", title: "Orchard Weekly", feed_url: "https://orchard.invented.example/rss", included: false },
];

test("free plan: up to 3 newsletters on; switching on a 4th says so and changes nothing (run 53)", async ({ page }) => {
  await seedFeeds(page, FOUR);
  await page.reload();
  await expect(page.getByTestId("plan-line")).toHaveText("Free plan: up to 3 newsletters. 3 of 3 on.");
  const fourth = page.getByRole("switch", { name: /Orchard Weekly/ });
  await expect(fourth).toHaveAttribute("aria-checked", "false");
  await fourth.click();
  await expect(page.getByTestId("picker-status")).toHaveText("The free plan includes up to 3 newsletters. Switch one off to add another.");
  await expect(fourth).toHaveAttribute("aria-checked", "false");
  expect((await storedFeeds(page)).filter((f) => f.included)).toHaveLength(3);
  await checkScreen(page, "free plan at its limit");
  // Switching one off makes room.
  await page.getByRole("switch", { name: /Harbor Notes/ }).click();
  await expect(page.getByTestId("plan-line")).toHaveText("Free plan: up to 3 newsletters. 2 of 3 on.");
  await fourth.click();
  await expect(fourth).toHaveAttribute("aria-checked", "true");
});

test("paid plan: no plan line and no limit (run 53)", async ({ page }) => {
  await seedFeeds(page, FOUR, "paid");
  await page.reload();
  await expect(page.getByTestId("feed-list")).toBeVisible();
  await expect(page.getByTestId("plan-line")).toHaveCount(0);
  const fourth = page.getByRole("switch", { name: /Orchard Weekly/ });
  await fourth.click();
  await expect(fourth).toHaveAttribute("aria-checked", "true");
  expect((await storedFeeds(page)).filter((f) => f.included)).toHaveLength(4);
});

test("free plan: switched-on mail senders count toward the 3 (run 58)", async ({ page }) => {
  const login = await page.request.post(`${FAKE_SUPABASE}/auth/v1/token?grant_type=password`, {
    data: { email: E2E_USER.email, password: E2E_USER.password },
  });
  const userId = (await login.json()).user.id as string;
  const r = await page.request.post(`${FAKE_SUPABASE}/__e2e/seed-briefing`, {
    data: {
      user_id: userId,
      feeds: FOUR.slice(0, 2),
      senders: [
        { sender_address: "news@sender1.invented.example", included: true },
        { sender_address: "news@sender2.invented.example", included: false },
      ],
    },
  });
  expect(r.ok()).toBe(true);
  await page.reload();
  await expect(page.getByTestId("plan-line")).toHaveText("Free plan: up to 3 newsletters. 3 of 3 on, including 1 mail sender.");
  // Two newsletters and one mail sender are on: a third newsletter is refused.
  await page.getByRole("switch", { name: /Harbor Notes/ }).click();
  await expect(page.getByTestId("plan-line")).toHaveText("Free plan: up to 3 newsletters. 2 of 3 on, including 1 mail sender.");
  await page.getByRole("switch", { name: /Harbor Notes/ }).click();
  await expect(page.getByRole("switch", { name: /Harbor Notes/ })).toHaveAttribute("aria-checked", "true");
});

// Polish (fresh-eyes review 2, critique 7): a newsletter's domain and check status are read,
// not glanced at, so they are set in DM Sans as written ("newsletter.strictlyvc.com"), not
// in uppercase Silkscreen, which wrapped mid-domain on a phone.
test("domains and check status read in DM Sans, as written", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await resetFake(page);
  await signIn(page, "/newsletters");
  const suggested = page.getByRole("list", { name: "Suggested newsletters" }).getByRole("listitem").first();
  await expect(suggested).toBeVisible();
  const login = await page.request.post(`${FAKE_SUPABASE}/auth/v1/token?grant_type=password`, {
    data: { email: E2E_USER.email, password: E2E_USER.password },
  });
  const userId = (await login.json()).user.id as string;
  const domainStyle = (row: ReturnType<Page["locator"]>) =>
    row.locator(".px-grow > :not(strong)").first().evaluate((el) => {
      const s = getComputedStyle(el);
      return { font: s.fontFamily, transform: s.textTransform };
    });
  const fresh = await domainStyle(suggested);
  expect(fresh.font).toMatch(/DM Sans/);
  expect(fresh.transform).toBe("none");

  const r = await page.request.post(`${FAKE_SUPABASE}/__e2e/seed-briefing`, {
    data: {
      user_id: userId,
      feeds: [{ id: "11111111-1111-4111-8111-111111111111", title: "The Invented Ledger", feed_url: "https://newsletter.ledger.invented.example/rss" }],
      newsletters: [],
      summaries: [],
    },
  });
  expect(r.ok()).toBe(true);
  await page.reload();
  const row = page.getByTestId("feed-row").first();
  await expect(row).toContainText("newsletter.ledger.invented.example");
  const mine = await domainStyle(row);
  expect(mine.font).toMatch(/DM Sans/);
  expect(mine.transform).toBe("none");
});

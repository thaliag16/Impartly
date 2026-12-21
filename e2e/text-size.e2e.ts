// Text follows the reader's text size (polish iteration 5; WCAG 1.4.4 and 1.4.10). The web
// equivalent of Dynamic Type: a browser's default text size sets the root font size, so the
// theme sizes type in rem. At 200% on a 375 px phone, every screen must double its reading
// text, need no sideways scrolling, and cut no text off.
import { expect, test, type Page } from "@playwright/test";
import { E2E_USER } from "./e2e-user.mjs";
import { signIn } from "./sign-in";

const FAKE_SUPABASE = `http://127.0.0.1:${Number(process.env.FAKE_AUTH_PORT ?? 54329)}`;

test.use({ viewport: { width: 375, height: 812 } });

async function seedBriefing(page: Page) {
  expect((await page.request.post(`${FAKE_SUPABASE}/__e2e/reset`)).ok()).toBe(true);
  const login = await page.request.post(`${FAKE_SUPABASE}/auth/v1/token?grant_type=password`, {
    data: { email: E2E_USER.email, password: E2E_USER.password },
  });
  const userId = (await login.json()).user.id as string;
  const LEDGER = "11111111-1111-4111-8111-111111111111";
  const r = await page.request.post(`${FAKE_SUPABASE}/__e2e/seed-briefing`, {
    data: {
      user_id: userId,
      feeds: [{ id: LEDGER, title: "The Invented Ledger", feed_url: "https://ledger.invented.example/rss" }],
      newsletters: [
        { id: "aaaaaaaa-0000-4000-8000-000000000001", feed_id: LEDGER, subject: "Larkspur Robotics raises a round", received_at: new Date().toISOString() },
      ],
      summaries: [{ newsletter_id: "aaaaaaaa-0000-4000-8000-000000000001", summary_text: "Larkspur Robotics raised 40 million dollars. Fernhill Capital led it." }],
      answer_usage: [],
    },
  });
  expect(r.ok()).toBe(true);
}

/** The reader's default text size at 200%: what Chrome's and Firefox's font-size settings do. */
const DOUBLE_TEXT = "html { font-size: 200% !important; }";

/** Sideways scrolling, and visible elements whose own text is cut off horizontally. */
async function overflow(page: Page) {
  return page.evaluate(() => {
    const doc = document.documentElement;
    const clipped: string[] = [];
    for (const el of Array.from(document.querySelectorAll<HTMLElement>("main *"))) {
      const style = getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden" || el.closest(".px-visually-hidden")) continue;
      const ownText = Array.from(el.childNodes).some((n) => n.nodeType === Node.TEXT_NODE && n.textContent!.trim());
      if (!ownText || el.clientWidth === 0) continue;
      if (el.scrollWidth > el.clientWidth + 1 && style.overflowX !== "visible") clipped.push(`${el.className}: ${el.textContent!.trim().slice(0, 40)}`);
      const r = el.getBoundingClientRect();
      if (r.right > doc.clientWidth + 1) clipped.push(`off-screen ${el.className}: ${el.textContent!.trim().slice(0, 40)}`);
    }
    return { sideways: doc.scrollWidth > doc.clientWidth + 1, clipped };
  });
}

const SCREENS: { path: string; signedIn: boolean; ready?: (page: Page) => Promise<void> }[] = [
  { path: "/login", signedIn: false },
  { path: "/privacy", signedIn: false },
  { path: "/", signedIn: true },
  { path: "/newsletters", signedIn: true },
  { path: "/settings", signedIn: true },
  { path: "/settings/listening", signedIn: true },
  { path: "/reports", signedIn: true },
  { path: "/mail", signedIn: true },
  {
    path: "/listen",
    signedIn: true,
    ready: (page) => expect(page.getByRole("button", { name: "Play", exact: true })).toBeEnabled({ timeout: 30_000 }),
  },
];

for (const screen of SCREENS) {
  test(`${screen.path} at 200% text: reading text doubles, nothing scrolls sideways or is cut off`, async ({ page }) => {
    await seedBriefing(page);
    if (screen.signedIn) await signIn(page, screen.path);
    else await page.goto(screen.path);
    await screen.ready?.(page);
    const body = page.locator("main .px-body, main .px-note").first();
    const normal = parseFloat(await body.evaluate((el) => getComputedStyle(el).fontSize));

    await page.addStyleTag({ content: DOUBLE_TEXT });
    const doubled = parseFloat(await body.evaluate((el) => getComputedStyle(el).fontSize));
    expect(doubled, "reading text follows the root size").toBeCloseTo(normal * 2, 0);
    const h1 = parseFloat(await page.locator("main h1").first().evaluate((el) => getComputedStyle(el).fontSize));
    expect(h1, "the heading grows too").toBeGreaterThan(normal * 2);
    expect(await overflow(page)).toEqual({ sideways: false, clipped: [] });
  });
}

// Polish iteration 11 (fresh-eyes review 2, critique 2): at the normal text size, headings
// and labels never break a word across lines ("newslet-ters"). Only at very large text may a
// word that cannot fit be broken, and the 200% tests above check that nothing then scrolls
// sideways. A word counts as split when its rendered text spans more than one line box.
async function splitWords(page: Page) {
  return page.evaluate(() => {
    const split: string[] = [];
    for (const el of Array.from(document.querySelectorAll<HTMLElement>("main h1, main h2, main .px-wordmark, main .px-label"))) {
      if (el.closest(".px-visually-hidden") || el.getClientRects().length === 0) continue;
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const text = node.textContent ?? "";
        for (const m of text.matchAll(/\S+/g)) {
          const range = document.createRange();
          range.setStart(node, m.index!);
          range.setEnd(node, m.index! + m[0].length);
          const tops = new Set(Array.from(range.getClientRects()).filter((r) => r.width > 0).map((r) => Math.round(r.top)));
          if (tops.size > 1) split.push(m[0]);
        }
      }
    }
    return split;
  });
}

for (const screen of [...SCREENS, { path: "/", signedIn: true, fresh: true }] as (typeof SCREENS[number] & { fresh?: boolean })[]) {
  test(`${screen.path}${screen.fresh ? " (no newsletters yet)" : ""} at normal text: no heading or label breaks a word`, async ({ page }) => {
    if (screen.fresh) expect((await page.request.post(`${FAKE_SUPABASE}/__e2e/reset`)).ok()).toBe(true);
    else await seedBriefing(page);
    if (screen.signedIn) await signIn(page, screen.path);
    else await page.goto(screen.path);
    await screen.ready?.(page);
    await page.evaluate(() => document.fonts.ready);
    expect(await splitWords(page)).toEqual([]);
  });
}

// Polish (carried backlog item): at very large text on a phone, the page heading still grows
// with the reader's setting, but less than body text, so fewer heading words must break
// across lines. At the normal size it is unchanged: 40 px on a phone and on a desktop.
test("the page heading grows with large text, but less than body text, on a phone", async ({ page }) => {
  expect((await page.request.post(`${FAKE_SUPABASE}/__e2e/reset`)).ok()).toBe(true);
  await signIn(page, "/");
  const h1 = page.getByRole("heading", { level: 1 });
  const size = async () => parseFloat(await h1.evaluate((el) => getComputedStyle(el).fontSize));
  expect(await size()).toBe(40);
  await page.addStyleTag({ content: DOUBLE_TEXT });
  const big = await size();
  expect(big / 40, "grows with the reader's text size").toBeGreaterThanOrEqual(1.4);
  expect(big / 40, "but less than double").toBeLessThanOrEqual(1.7);
  console.log(`[text-size] heading words split at 200% on a 375 px phone: ${JSON.stringify(await splitWords(page))}`);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addStyleTag({ content: "html { font-size: 100% !important; }" });
  expect(await size()).toBe(40);
});

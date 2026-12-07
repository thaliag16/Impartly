// Run 46: home leads to the next step (Thalia: "make sure the app is intuitive and simple to
// follow"). With no newsletters, the one main action is "Pick newsletters"; with some on,
// it is "Listen to your briefing". Three numbered steps say how Impartly works.

import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { E2E_USER } from "./e2e-user.mjs";
import { signIn } from "./sign-in";

const FAKE_SUPABASE = `http://127.0.0.1:${Number(process.env.FAKE_AUTH_PORT ?? 54329)}`;
const WATERMELON_RGB = "rgb(238, 106, 130)";

async function seed(page: Page, feeds: { id: string; title: string; feed_url: string }[]) {
  expect((await page.request.post(`${FAKE_SUPABASE}/__e2e/reset`)).ok()).toBe(true);
  const login = await page.request.post(`${FAKE_SUPABASE}/auth/v1/token?grant_type=password`, {
    data: { email: E2E_USER.email, password: E2E_USER.password },
  });
  const userId = (await login.json()).user.id as string;
  const r = await page.request.post(`${FAKE_SUPABASE}/__e2e/seed-briefing`, { data: { user_id: userId, feeds, newsletters: [], summaries: [] } });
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

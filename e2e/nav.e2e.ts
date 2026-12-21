// One navigation set on every inner screen (polish, fresh-eyes review 2, critiques 3 and 4).
// Each of Newsletters, Delivery time, Listening, Reports and Mail ends with the same page
// links in the same order, the current page marked, and Sign out after them, never in the
// header above the page's own heading. Home (the hub) and the player keep their own.
import { expect, test } from "@playwright/test";
import { signIn } from "./sign-in";

const FAKE_SUPABASE = `http://127.0.0.1:${Number(process.env.FAKE_AUTH_PORT ?? 54329)}`;

const PAGES = [
  { name: "Home", href: "/" },
  { name: "Listen", href: "/listen" },
  { name: "Newsletters", href: "/newsletters" },
  { name: "Reports", href: "/reports" },
  { name: "Delivery time", href: "/settings" },
];

const SCREENS = [
  { path: "/newsletters", current: "Newsletters" },
  { path: "/settings", current: "Delivery time" },
  { path: "/settings/listening", current: "Delivery time" },
  { path: "/reports", current: "Reports" },
  { path: "/mail", current: null },
];

for (const screen of SCREENS) {
  test(`${screen.path} ends with the shared page links and Sign out below the content`, async ({ page }) => {
    expect((await page.request.post(`${FAKE_SUPABASE}/__e2e/reset`)).ok()).toBe(true);
    await signIn(page, screen.path);
    const nav = page.getByRole("navigation", { name: "Pages" });
    await expect(nav).toHaveCount(1);
    const links = nav.getByRole("link");
    await expect(links).toHaveText(PAGES.map((p) => p.name));
    for (const [i, p] of PAGES.entries()) {
      await expect(links.nth(i)).toHaveAttribute("href", p.href);
      if (p.name === screen.current) await expect(links.nth(i)).toHaveAttribute("aria-current", "page");
      else await expect(links.nth(i)).not.toHaveAttribute("aria-current", "page");
    }
    const h1 = await page.getByRole("heading", { level: 1 }).boundingBox();
    const navBox = await nav.boundingBox();
    const signOut = page.getByRole("button", { name: "Sign out" });
    await expect(signOut).toHaveCount(1);
    const signOutBox = await signOut.boundingBox();
    expect(navBox!.y, "page links come after the heading").toBeGreaterThan(h1!.y);
    expect(signOutBox!.y, "Sign out comes after the page links").toBeGreaterThan(navBox!.y);
    await expect(page.locator("header").getByRole("button", { name: "Sign out" })).toHaveCount(0);
  });
}

// Privacy, in plain words (polish iteration 4).
//
// 1. /privacy says what Impartly keeps and sends, section by section, and is public: it is
//    linked from sign-in, so it must open before anyone has an account.
// 2. Sign-in and Home link to it.
// 3. Before the browser has ever been allowed to use the mic, Listen says what Ask does with
//    it (listens only after the tap, turns speech into text on the device) next to the Ask
//    button, with a link to the voice section. Once the mic is allowed, the note goes.
// 4. If the mic is refused, Ask says how to allow it, not just that it failed.
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { E2E_USER } from "./e2e-user.mjs";
import { signIn } from "./sign-in";

const FAKE_SUPABASE = `http://127.0.0.1:${Number(process.env.FAKE_AUTH_PORT ?? 54329)}`;
const LEDGER = "11111111-1111-4111-8111-111111111111";

async function openListen(page: Page) {
  expect((await page.request.post(`${FAKE_SUPABASE}/__e2e/reset`)).ok()).toBe(true);
  const login = await page.request.post(`${FAKE_SUPABASE}/auth/v1/token?grant_type=password`, {
    data: { email: E2E_USER.email, password: E2E_USER.password },
  });
  const userId = (await login.json()).user.id as string;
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
  await signIn(page, "/listen");
  await expect(page.getByRole("button", { name: "Play", exact: true })).toBeEnabled({ timeout: 30_000 });
}

test("the privacy page is public and covers voice, questions, newsletters, mail, analytics and the account", async ({ page }) => {
  const response = await page.goto("/privacy");
  expect(response?.status()).toBe(200);
  await expect(page).toHaveURL(/\/privacy$/); // not sent to sign-in
  await expect(page.getByRole("heading", { level: 1, name: "Privacy" })).toBeVisible();
  for (const id of ["voice", "questions", "newsletters", "speech", "mail", "analytics", "account"]) {
    await expect(page.locator(`section#${id} h2`), id).toBeVisible();
  }
  // The claims the code keeps (see the page's source comments): spot-check the ones that matter most.
  await expect(page.locator("#voice")).toContainText("never leaves your device");
  await expect(page.locator("#questions")).toContainText("does not keep your questions or the answers");
  await expect(page.locator("#mail")).toContainText("read-only");
  await expect(page.getByRole("link", { name: "impartly", exact: true })).toHaveAttribute("href", "/");
  const axe = await new AxeBuilder({ page }).analyze();
  expect(axe.violations.map((v) => v.id)).toEqual([]);
});

test("sign-in and Home link to the privacy page", async ({ page }) => {
  await page.goto("/login");
  await expect(page.getByRole("link", { name: "Privacy" })).toHaveAttribute("href", "/privacy");
  await signIn(page, "/");
  await expect(page.getByRole("link", { name: "Privacy" })).toHaveAttribute("href", "/privacy");
});

test.describe("before the mic has been allowed", () => {
  test.use({ permissions: [] });

  test("Listen explains what Ask does with the mic, next to the Ask button", async ({ page }) => {
    await openListen(page);
    const note = page.getByTestId("mic-note");
    await expect(note).toBeVisible();
    await expect(note).toContainText("only after you tap Ask");
    await expect(note).toContainText("on this device");
    await expect(note.getByRole("link")).toHaveAttribute("href", "/privacy#voice");
    // The Ask button names the note, so a screen reader hears it before the browser's prompt.
    const describedBy = await page.getByRole("button", { name: "Ask" }).getAttribute("aria-describedby");
    expect(describedBy).toBe(await note.getAttribute("id"));
  });
});

test("once the mic is allowed, the note is gone", async ({ page }) => {
  await openListen(page); // the UI tests' browser has the mic allowed
  await expect(page.getByRole("button", { name: "Ask" })).toBeEnabled();
  await expect(page.getByTestId("mic-note")).toHaveCount(0);
});

test("a refused mic says how to allow it", async ({ page }) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      throw new DOMException("Permission denied", "NotAllowedError");
    };
  });
  await openListen(page);
  await page.getByRole("button", { name: "Ask" }).click();
  await expect(page.getByTestId("player-status")).toHaveText(
    "Impartly isn't allowed to use the microphone. Allow it for this site in your browser's settings, then tap Ask again.",
  );
});

// Polish (fresh-eyes review 2, critique 6): Mail says what connecting does before asking,
// in the same words as /privacy: optional (public feeds need no mailbox), read-only, never
// sends, deletes or changes mail, and can be disconnected at any time.
test("Mail explains what connecting Gmail does and doesn't do before asking", async ({ page }) => {
  expect((await page.request.post(`${FAKE_SUPABASE}/__e2e/reset`)).ok()).toBe(true);
  await signIn(page, "/mail");
  const about = page.getByTestId("mail-about");
  await expect(about).toContainText("optional");
  await expect(about).toContainText("public feeds");
  await expect(about).toContainText("read-only");
  await expect(about).toContainText("never send, delete or change your mail");
  await expect(about).toContainText("disconnect at any time");
  await expect(about.getByRole("link", { name: "Privacy" })).toHaveAttribute("href", "/privacy#mail");
  const aboutBox = await about.boundingBox();
  const connectBox = await page.getByTestId("connect-gmail").boundingBox();
  expect(aboutBox!.y, "the explanation comes before the button").toBeLessThan(connectBox!.y);
});

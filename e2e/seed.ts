// Shared UI-test setup: reset the fake Supabase and seed one briefing for the test user
// (polish iteration 7; the fresh-eyes review found this copied into ten test files). New
// tests use this; older files move over as they are next touched.
import { expect, type Page } from "@playwright/test";
import { E2E_USER } from "./e2e-user.mjs";

export const FAKE_SUPABASE = `http://127.0.0.1:${Number(process.env.FAKE_AUTH_PORT ?? 54329)}`;
export const LEDGER = "11111111-1111-4111-8111-111111111111";
export const LEDGER_ISSUE = "aaaaaaaa-0000-4000-8000-000000000001";

/** Resets the fake database and gives the test user one newsletter with one summarized issue. */
export async function seedOneBriefing(page: Page, extra: Record<string, unknown> = {}): Promise<void> {
  expect((await page.request.post(`${FAKE_SUPABASE}/__e2e/reset`)).ok()).toBe(true);
  const login = await page.request.post(`${FAKE_SUPABASE}/auth/v1/token?grant_type=password`, {
    data: { email: E2E_USER.email, password: E2E_USER.password },
  });
  const userId = (await login.json()).user.id as string;
  const r = await page.request.post(`${FAKE_SUPABASE}/__e2e/seed-briefing`, {
    data: {
      user_id: userId,
      feeds: [{ id: LEDGER, title: "The Invented Ledger", feed_url: "https://ledger.invented.example/rss" }],
      newsletters: [{ id: LEDGER_ISSUE, feed_id: LEDGER, subject: "Larkspur Robotics raises a round", received_at: new Date().toISOString() }],
      summaries: [
        {
          newsletter_id: LEDGER_ISSUE,
          summary_text: "Larkspur Robotics raised 40 million dollars. Fernhill Capital led it. The company builds warehouse robots.",
        },
      ],
      answer_usage: [],
      ...extra,
    },
  });
  expect(r.ok()).toBe(true);
}

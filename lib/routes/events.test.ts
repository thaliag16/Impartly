// POST /api/events (run 64): the browser's analytics events reach PostHog only through
// here. Signed-in and same-origin only; the user id comes from the session, never the body;
// each event is checked against the allow list; a per-user cap. Fake dependencies: no network.
import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { createEventLimiter, handleEvents, type EventsRouteDeps } from "./events";

const ORIGIN = "http://localhost:3000";
const USER = "6f1d2c3b-4a5e-4f60-8a7b-9c0d1e2f3a4b";
const CONFIG = { key: "phc_invented_test_key_0000000000000000000000", host: "https://us.i.posthog.com" };

const post = (body: unknown, headers: Record<string, string> = { origin: ORIGIN }) =>
  new NextRequest(`${ORIGIN}/api/events`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

function deps(over: Partial<EventsRouteDeps> = {}) {
  const sent: { userId: string; input: unknown }[] = [];
  const d: EventsRouteDeps = {
    getUser: async () => ({ id: USER }),
    config: () => CONFIG,
    capture: async (_config, userId, input) => {
      sent.push({ userId, input });
      return true;
    },
    allow: () => true,
    ...over,
  };
  return { d, sent };
}

describe("handleEvents", () => {
  it("sends an allowed event for the signed-in user", async () => {
    const { d, sent } = deps();
    const res = await handleEvents(post({ event: "briefing_played" }), d);
    expect(res.status).toBe(204);
    expect(sent).toEqual([{ userId: USER, input: { event: "briefing_played", properties: {} } }]);
  });

  it("ignores any user id in the body", async () => {
    const { d, sent } = deps();
    await handleEvents(post({ event: "briefing_played", distinct_id: "someone-else", userId: "x" }), d);
    expect(sent.map((s) => s.userId)).toEqual([USER]);
    expect(sent[0].input).toEqual({ event: "briefing_played", properties: {} });
  });

  it("refuses a cross-site post and an anonymous one, sending nothing", async () => {
    const { d, sent } = deps();
    expect((await handleEvents(post({ event: "briefing_played" }, { origin: "https://evil.invented.example" }), d)).status).toBe(403);
    const anon = deps({ getUser: async () => null });
    expect((await handleEvents(post({ event: "briefing_played" }), anon.d)).status).toBe(401);
    expect([...sent, ...anon.sent]).toEqual([]);
  });

  it("refuses an event off the list or a malformed body, sending nothing", async () => {
    const { d, sent } = deps();
    expect((await handleEvents(post({ event: "briefing_played", properties: { subject: "Invented" } }), d)).status).toBe(400);
    expect((await handleEvents(post({ event: "summary_text" }), d)).status).toBe(400);
    expect((await handleEvents(post("not json"), d)).status).toBe(400);
    expect(sent).toEqual([]);
  });

  it("answers 204 and sends nothing when analytics is off", async () => {
    const { d, sent } = deps({ config: () => null });
    expect((await handleEvents(post({ event: "briefing_played" }), d)).status).toBe(204);
    expect(sent).toEqual([]);
  });

  it("drops events past the per-user cap with 429", async () => {
    const { d, sent } = deps({ allow: () => false });
    expect((await handleEvents(post({ event: "briefing_played" }), d)).status).toBe(429);
    expect(sent).toEqual([]);
  });

  it("still answers 204 when PostHog refuses or fails, so the page never sees an error", async () => {
    const failing = deps({ capture: async () => false });
    expect((await handleEvents(post({ event: "briefing_played" }), failing.d)).status).toBe(204);
    const throwing = deps({
      capture: async () => {
        throw new Error("offline");
      },
    });
    expect((await handleEvents(post({ event: "briefing_played" }), throwing.d)).status).toBe(204);
  });
});

describe("createEventLimiter", () => {
  it("allows up to the cap per user per window, then refuses until the window passes", () => {
    let now = 0;
    const allow = createEventLimiter({ max: 3, windowMs: 60_000, now: () => now });
    expect([allow("a"), allow("a"), allow("a"), allow("a")]).toEqual([true, true, true, false]);
    expect(allow("b")).toBe(true);
    now = 60_001;
    expect(allow("a")).toBe(true);
  });
});

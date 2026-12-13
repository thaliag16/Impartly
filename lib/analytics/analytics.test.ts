// Product analytics (run 63; Thalia 2026-12-08 "Yes, US, no replay"). Events are named,
// allow-listed and carry numbers, booleans or fixed choices only: never newsletter text,
// summaries, subjects, addresses, questions or answers. The server sends them to PostHog's
// capture API with the signed-in user's id; nothing is sent when POSTHOG_KEY is not set.

import { describe, expect, it } from "vitest";
import { ANALYTICS_EVENTS, parseAnalyticsEvent } from "./events";
import { analyticsConfig, captureEvent } from "./posthog";

const USER = "6f1d2c3b-4a5e-4f60-8a7b-9c0d1e2f3a4b";
const NOW = new Date("2026-12-12T15:00:00Z");
const KEY = "phc_invented_test_key_0000000000000000000000";

function recorder(response: { ok: boolean } | Error = { ok: true }) {
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  const fetcher = async (url: string | URL, init?: RequestInit) => {
    calls.push({ url: String(url), body: JSON.parse(String(init?.body)) });
    if (response instanceof Error) throw response;
    return response as Response;
  };
  return { calls, fetcher: fetcher as typeof fetch };
}

describe("parseAnalyticsEvent", () => {
  it("accepts an allowed event with allowed properties", () => {
    expect(parseAnalyticsEvent({ event: "answer_spoken", properties: { first_audio_ms: 2400, searches: 1 } })).toEqual({
      event: "answer_spoken",
      properties: { first_audio_ms: 2400, searches: 1 },
    });
    expect(parseAnalyticsEvent({ event: "briefing_played" })).toEqual({ event: "briefing_played", properties: {} });
  });

  it.each([
    ["an unknown event", { event: "page_text", properties: {} }],
    ["a property not on the list", { event: "briefing_played", properties: { subject: "Invented subject line" } }],
    ["text where a number goes", { event: "answer_spoken", properties: { first_audio_ms: "slow", searches: 1 } }],
    ["a choice not on the list", { event: "render_finished", properties: { rtf: 0.6, path: "gpu please", cached_share: 0 } }],
    ["a negative count", { event: "briefing_loaded", properties: { items: -1, reports: 1 } }],
    ["a number that is not finite", { event: "render_finished", properties: { rtf: Infinity, path: "wasm", cached_share: 0 } }],
    ["a catalog id that is free text", { event: "newsletter_switched", properties: { catalog_id: "My bank statement", on: true } }],
    ["not an object", "briefing_played"],
    ["no properties object", { event: "briefing_played", properties: ["x"] }],
  ])("refuses %s", (_label, input) => {
    expect(parseAnalyticsEvent(input)).toBeNull();
  });

  it("lists no property that could carry free text", () => {
    for (const spec of Object.values(ANALYTICS_EVENTS)) {
      for (const kind of Object.values(spec)) {
        expect(["count", "number", "boolean", "slug"].includes(kind as string) || Array.isArray(kind)).toBe(true);
      }
    }
  });
});

describe("analyticsConfig", () => {
  it("is off without a key, and defaults to PostHog's US host", () => {
    expect(analyticsConfig({})).toBeNull();
    expect(analyticsConfig({ POSTHOG_KEY: "  " })).toBeNull();
    expect(analyticsConfig({ POSTHOG_KEY: KEY })).toEqual({ key: KEY, host: "https://us.i.posthog.com" });
  });

  it("takes another https host (EU, self-hosted), never plain http", () => {
    expect(analyticsConfig({ POSTHOG_KEY: KEY, POSTHOG_HOST: "https://eu.i.posthog.com/" })).toEqual({
      key: KEY,
      host: "https://eu.i.posthog.com",
    });
    expect(analyticsConfig({ POSTHOG_KEY: KEY, POSTHOG_HOST: "http://posthog.invented.example" })).toBeNull();
    expect(analyticsConfig({ POSTHOG_KEY: KEY, POSTHOG_HOST: "not a url" })).toBeNull();
  });
});

describe("captureEvent", () => {
  const config = { key: KEY, host: "https://us.i.posthog.com" };

  it("sends nothing when analytics is off", async () => {
    const r = recorder();
    expect(await captureEvent(null, USER, { event: "briefing_played" }, { fetcher: r.fetcher, now: NOW })).toBe(false);
    expect(r.calls).toEqual([]);
  });

  it("sends one allowed event to the capture API, identified by the user id only", async () => {
    const r = recorder();
    const ok = await captureEvent(
      config,
      USER,
      { event: "answer_spoken", properties: { first_audio_ms: 2400, searches: 1 } },
      { fetcher: r.fetcher, now: NOW },
    );
    expect(ok).toBe(true);
    expect(r.calls).toEqual([
      {
        url: "https://us.i.posthog.com/i/v0/e/",
        body: {
          api_key: KEY,
          event: "answer_spoken",
          distinct_id: USER,
          timestamp: "2026-12-12T15:00:00.000Z",
          properties: { first_audio_ms: 2400, searches: 1, $lib: "impartly-server" },
        },
      },
    ]);
  });

  it("refuses an event off the list or a user id that is not a uuid, sending nothing", async () => {
    const r = recorder();
    expect(await captureEvent(config, USER, { event: "summary_text", properties: {} }, { fetcher: r.fetcher, now: NOW })).toBe(false);
    expect(await captureEvent(config, "me@invented.example", { event: "briefing_played" }, { fetcher: r.fetcher, now: NOW })).toBe(false);
    expect(r.calls).toEqual([]);
  });

  it("never throws: a failed or refused send is false", async () => {
    expect(await captureEvent(config, USER, { event: "briefing_played" }, { fetcher: recorder(new Error("offline")).fetcher, now: NOW })).toBe(false);
    expect(await captureEvent(config, USER, { event: "briefing_played" }, { fetcher: recorder({ ok: false }).fetcher, now: NOW })).toBe(false);
  });
});

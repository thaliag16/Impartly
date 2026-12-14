// track() (run 64): the browser's side of /api/events. It never blocks or breaks the page:
// fire-and-forget, keepalive so an event survives navigation, errors swallowed, and an
// event off the allow list is dropped before it leaves the browser.
import { describe, expect, it } from "vitest";
import { track } from "./track";

function recorder(fail = false) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    if (fail) throw new Error("offline");
    return new Response(null, { status: 204 });
  }) as unknown as typeof fetch;
  return { calls, fetcher };
}

describe("track", () => {
  it("posts an allowed event to /api/events with keepalive", async () => {
    const r = recorder();
    await track("answer_spoken", { first_audio_ms: 2400, searches: 1 }, { fetch: r.fetcher });
    expect(r.calls).toHaveLength(1);
    expect(r.calls[0].url).toBe("/api/events");
    expect(r.calls[0].init.method).toBe("POST");
    expect(r.calls[0].init.keepalive).toBe(true);
    expect(JSON.parse(String(r.calls[0].init.body))).toEqual({
      event: "answer_spoken",
      properties: { first_audio_ms: 2400, searches: 1 },
    });
  });

  it("drops an event off the list without a request", async () => {
    const r = recorder();
    // @ts-expect-error: not an allowed event name
    await track("summary_text", {}, { fetch: r.fetcher });
    await track("briefing_played", { subject: "Invented" } as never, { fetch: r.fetcher });
    expect(r.calls).toEqual([]);
  });

  it("never throws when the request fails", async () => {
    await expect(track("briefing_played", {}, { fetch: recorder(true).fetcher })).resolves.toBeUndefined();
  });
});

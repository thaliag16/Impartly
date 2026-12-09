// Run 57: the /reports screen's server logic. Every input comes from the browser and is
// checked here before the server-only SQL functions (tested on real Postgres in
// tests/db/reports-manage.test.ts) are called with the signed-in user's id.

import { describe, expect, it } from "vitest";
import type { Rpc } from "../mail/token-store";
import { createReport, deleteReport, saveReport } from "./manage";
import { REPORT_ERROR_MESSAGES } from "./types";

const USER = "11111111-1111-4111-8111-111111111111";
const REPORT = "22222222-2222-4222-8222-222222222222";
const FEED_A = "33333333-3333-4333-8333-333333333333";
const FEED_B = "44444444-4444-4444-8444-444444444444";

function recorder(results: Record<string, unknown> = {}) {
  const calls: { fn: string; args: Record<string, unknown> }[] = [];
  const rpc: Rpc = async (fn, args) => {
    calls.push({ fn, args });
    const r = fn in results ? results[fn] : true;
    if (r instanceof Error) throw r;
    return r;
  };
  return { rpc, calls };
}

const good = { name: "  Evening  ", deliveryTime: "18:00", timezone: "Europe/London", feedIds: [FEED_A, FEED_B] };

describe("saveReport", () => {
  it("sets the newsletters, then the name, time and zone, for the signed-in user", async () => {
    const r = recorder();
    expect(await saveReport(USER, REPORT, good, r.rpc)).toEqual({ ok: true });
    expect(r.calls).toEqual([
      { fn: "reports_set_feeds", args: { p_user_id: USER, p_report_id: REPORT, p_feed_ids: [FEED_A, FEED_B] } },
      {
        fn: "reports_update",
        args: { p_user_id: USER, p_report_id: REPORT, p_name: "Evening", p_delivery_time: "18:00", p_timezone: "Europe/London" },
      },
    ]);
  });

  it("drops repeated newsletter ids and lower-cases them", async () => {
    const r = recorder();
    await saveReport(USER, REPORT, { ...good, feedIds: [FEED_A.toUpperCase(), FEED_A] }, r.rpc);
    expect(r.calls[0].args.p_feed_ids).toEqual([FEED_A]);
  });

  it.each([
    ["a missing name", { ...good, name: "   " }],
    ["a 61-character name", { ...good, name: "x".repeat(61) }],
    ["a control character in the name", { ...good, name: "Eve\u0000ning" }],
    ["a time off the 15-minute list", { ...good, deliveryTime: "18:07" }],
    ["an unknown zone", { ...good, timezone: "Mars/Olympus" }],
    ["a newsletter id that is not a uuid", { ...good, feedIds: ["x"] }],
    ["newsletters that are not a list", { ...good, feedIds: "x" }],
    ["more than 200 newsletters", { ...good, feedIds: Array.from({ length: 201 }, () => FEED_A) }],
    ["no input at all", null],
  ])("refuses %s before calling the database", async (_label, input) => {
    const r = recorder();
    expect(await saveReport(USER, REPORT, input, r.rpc)).toEqual({ ok: false, error: "invalid_input" });
    expect(r.calls).toEqual([]);
  });

  it("refuses a report id that is not a uuid", async () => {
    const r = recorder();
    expect(await saveReport(USER, "nope", good, r.rpc)).toEqual({ ok: false, error: "invalid_input" });
    expect(r.calls).toEqual([]);
  });

  it("the free limit (IMP01) is the free_limit error, and the name is not saved", async () => {
    const r = recorder({ reports_set_feeds: new Error("reports_set_feeds failed (IMP01)") });
    expect(await saveReport(USER, REPORT, good, r.rpc)).toEqual({ ok: false, error: "free_limit" });
    expect(r.calls.map((c) => c.fn)).toEqual(["reports_set_feeds"]);
  });

  it("a report or newsletter that is not the user's (22023) is not_found", async () => {
    const r = recorder({ reports_set_feeds: new Error("reports_set_feeds failed (22023)") });
    expect(await saveReport(USER, REPORT, good, r.rpc)).toEqual({ ok: false, error: "not_found" });
  });

  it("reports_update returning false is not_found; other errors are failed", async () => {
    expect(await saveReport(USER, REPORT, good, recorder({ reports_update: false }).rpc)).toEqual({ ok: false, error: "not_found" });
    expect(await saveReport(USER, REPORT, good, recorder({ reports_update: new Error("x failed (57014)") }).rpc)).toEqual({
      ok: false,
      error: "failed",
    });
  });
});

describe("createReport", () => {
  it("makes an empty report with the checked name, time and zone", async () => {
    const r = recorder({ reports_create: REPORT });
    expect(await createReport(USER, { name: " Lunch ", deliveryTime: "12:30", timezone: "UTC" }, r.rpc)).toEqual({ ok: true, id: REPORT });
    expect(r.calls).toEqual([
      { fn: "reports_create", args: { p_user_id: USER, p_name: "Lunch", p_delivery_time: "12:30", p_timezone: "UTC" } },
    ]);
  });

  it("the free plan's one report (IMP01) is the report_limit error", async () => {
    const r = recorder({ reports_create: new Error("reports_create failed (IMP01)") });
    expect(await createReport(USER, { name: "Lunch", deliveryTime: "12:30", timezone: "UTC" }, r.rpc)).toEqual({
      ok: false,
      error: "report_limit",
    });
  });

  it("checks its input like saveReport", async () => {
    const r = recorder();
    expect(await createReport(USER, { name: "", deliveryTime: "12:30", timezone: "UTC" }, r.rpc)).toEqual({ ok: false, error: "invalid_input" });
    expect(r.calls).toEqual([]);
  });
});

describe("deleteReport", () => {
  it("deletes the user's report; false (the first report, or not theirs) is not_found", async () => {
    const r = recorder();
    expect(await deleteReport(USER, REPORT, r.rpc)).toEqual({ ok: true });
    expect(r.calls).toEqual([{ fn: "reports_delete", args: { p_user_id: USER, p_report_id: REPORT } }]);
    expect(await deleteReport(USER, REPORT, recorder({ reports_delete: false }).rpc)).toEqual({ ok: false, error: "not_found" });
    expect(await deleteReport(USER, "nope", recorder().rpc)).toEqual({ ok: false, error: "invalid_input" });
  });
});

describe("messages", () => {
  it("has a plain message for every error", () => {
    expect(REPORT_ERROR_MESSAGES).toEqual({
      invalid_input: "Check the name (1 to 60 characters), the time and the time zone.",
      free_limit: "The free plan includes up to 3 newsletters. Untick one to add another.",
      report_limit: "The free plan includes one report.",
      not_found: "That report or newsletter is no longer there. Reload the page.",
      failed: "Could not save. Try again.",
      signed_out: "You are signed out. Sign in again to save.",
    });
  });
});

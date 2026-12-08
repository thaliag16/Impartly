// Run 55: the scheduled pull follows reports (Thalia, 2026-12-07: on paid, each report has
// its own delivery time). On real Postgres with the migrations: a user is due at the
// latest delivery of any of their reports that holds a newsletter (and always of their
// first report, which also stands for their mailbox until run 58), so a morning and an
// evening report each get a pull before their time. One pull still fetches all of the
// user's switched-on newsletters (every one is in a report). Users with no report yet keep
// the old rule (their delivery setting, else 07:00 UTC).

import { randomUUID } from "node:crypto";
import type pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Rpc } from "../../lib/mail";
import { createRpcScheduleStore, type ScheduleStore } from "../../lib/schedule";
import { as, createTestDatabase, databaseUrl, type TestDatabase } from "./harness";

function rpcOn(client: pg.Client): Rpc {
  return async (fn, args) => {
    const names = Object.keys(args);
    const sql = `select public.${fn}(${names.map((n, i) => `${n} => $${i + 1}`).join(", ")}) as result`;
    const r = await as(client, { kind: "service" }, (q) => q(sql, names.map((n) => args[n])));
    return r.rows[0].result;
  };
}

describe.skipIf(!databaseUrl)("the scheduled pull follows reports, on real Postgres", () => {
  let db: TestDatabase;
  let store: ScheduleStore;
  const q = (sql: string, params?: unknown[]) => db.admin.query(sql, params);

  const newUser = async (tier: "free" | "paid", settings?: { time: string; tz: string }) => {
    const id = randomUUID();
    await q("insert into auth.users (id) values ($1)", [id]);
    await q("insert into public.account_tiers (user_id, tier) values ($1, $2)", [id, tier]);
    if (settings) {
      await q("insert into public.user_settings (user_id, delivery_time, timezone) values ($1, $2, $3)", [
        id,
        settings.time,
        settings.tz,
      ]);
    }
    return id;
  };
  const addFeed = async (userId: string, url: string) =>
    (
      await q(
        "insert into public.web_feeds (user_id, feed_url, feed_format, title) values ($1, $2, 'rss', 'Invented feed') returning id",
        [userId, url],
      )
    ).rows[0].id as string;
  const addMailbox = (userId: string) =>
    q(
      "insert into public.mail_connections (user_id, provider, account_address, token_secret_id) values ($1, 'gmail', 'invented@mail.example', $2)",
      [userId, randomUUID()],
    );
  const createReport = async (userId: string, name: string, time: string, tz: string) =>
    (
      await as(db.admin, { kind: "service" }, (s) =>
        s("select public.reports_create($1, $2, $3, $4) as id", [userId, name, time, tz]),
      )
    ).rows[0].id as string;
  /** Moves a newsletter into the given report only. */
  const moveTo = async (reportId: string, feedId: string, userId: string) => {
    await q("delete from public.report_feeds where feed_id = $1", [feedId]);
    await q("insert into public.report_feeds (report_id, feed_id, user_id) values ($1, $2, $3)", [reportId, feedId, userId]);
  };
  const claim = (now: string, owner = randomUUID()) =>
    store.claimNext({ now: new Date(now), leadMinutes: 30, leaseSeconds: 120, owner });
  const due = async (now: string) => (await claim(now))?.dueFor.toISOString() ?? null;
  const anyDue = async (now: string) =>
    (await q("select private.pull_any_due($1::timestamptz, 30) as d", [now])).rows[0].d as boolean;
  /** Claims and completes the user's pull at `now`; returns the delivery it was for. */
  const pullAt = async (now: string) => {
    const owner = randomUUID();
    const c = await claim(now, owner);
    if (!c) return null;
    await store.finish({ userId: c.userId, owner, now: new Date(now), outcome: "complete", retryAt: null, error: null });
    return c.dueFor.toISOString();
  };

  beforeAll(async () => {
    db = await createTestDatabase();
    store = createRpcScheduleStore(rpcOn(db.admin));
  }, 60_000);

  afterAll(async () => {
    await db?.close();
  });

  // Claims look at every user, so each test starts with none.
  beforeEach(async () => {
    await q("delete from auth.users");
  });

  it("a morning and an evening report each get a pull before their own time", async () => {
    const u = await newUser("paid", { time: "07:00", tz: "UTC" });
    await addFeed(u, "https://morning.example/feed");
    const evening = await createReport(u, "Evening", "18:00", "UTC");
    await moveTo(evening, await addFeed(u, "https://evening.example/feed"), u);

    expect(await pullAt("2026-11-24T06:30:00Z")).toBe("2026-11-24T07:00:00.000Z");
    expect(await due("2026-11-24T07:05:00Z")).toBeNull();
    expect(await anyDue("2026-11-24T17:29:00Z")).toBe(false);
    expect(await due("2026-11-24T17:29:00Z")).toBeNull();
    expect(await anyDue("2026-11-24T17:30:00Z")).toBe(true);
    expect(await pullAt("2026-11-24T17:30:00Z")).toBe("2026-11-24T18:00:00.000Z");
    expect(await due("2026-11-24T18:10:00Z")).toBeNull();
    // The next morning comes due again.
    expect(await pullAt("2026-11-25T06:30:00Z")).toBe("2026-11-25T07:00:00.000Z");
  });

  it("each report keeps its own timezone", async () => {
    const u = await newUser("paid", { time: "07:00", tz: "UTC" });
    await addFeed(u, "https://a.example/feed");
    const tokyo = await createReport(u, "Tokyo evening", "18:00", "Asia/Tokyo"); // 09:00Z
    await moveTo(tokyo, await addFeed(u, "https://b.example/feed"), u);
    await pullAt("2026-11-24T06:30:00Z");
    expect(await due("2026-11-24T08:29:00Z")).toBeNull();
    expect(await pullAt("2026-11-24T08:30:00Z")).toBe("2026-11-24T09:00:00.000Z");
  });

  it("a report with no newsletters does not cause a pull", async () => {
    const u = await newUser("paid", { time: "07:00", tz: "UTC" });
    await addFeed(u, "https://a.example/feed");
    await createReport(u, "Empty", "12:00", "UTC");
    await pullAt("2026-11-24T06:30:00Z");
    expect(await anyDue("2026-11-24T11:45:00Z")).toBe(false);
    expect(await due("2026-11-24T11:45:00Z")).toBeNull();
  });

  it("the first report counts even when its newsletters moved elsewhere, for the mailbox", async () => {
    const u = await newUser("paid", { time: "07:00", tz: "UTC" });
    const feed = await addFeed(u, "https://a.example/feed");
    const evening = await createReport(u, "Evening", "18:00", "UTC");
    await moveTo(evening, feed, u);
    await addMailbox(u);
    expect(await pullAt("2026-11-24T06:30:00Z")).toBe("2026-11-24T07:00:00.000Z");
    expect(await pullAt("2026-11-24T17:30:00Z")).toBe("2026-11-24T18:00:00.000Z");
  });

  it("a user with no report yet (a mailbox only) keeps their delivery setting", async () => {
    const u = await newUser("free", { time: "09:00", tz: "UTC" });
    await addMailbox(u);
    expect((await q("select count(*)::int as n from public.reports where user_id = $1", [u])).rows[0].n).toBe(0);
    expect(await pullAt("2026-11-24T08:30:00Z")).toBe("2026-11-24T09:00:00.000Z");
  });

  it("free, one report: due at that report's time, as before", async () => {
    const u = await newUser("free", { time: "06:15", tz: "Europe/Berlin" }); // 05:15Z in November
    await addFeed(u, "https://a.example/feed");
    await pullAt("2026-11-23T12:00:00Z");
    expect(await due("2026-11-24T04:44:00Z")).toBeNull();
    expect(await pullAt("2026-11-24T04:45:00Z")).toBe("2026-11-24T05:15:00.000Z");
  });
});

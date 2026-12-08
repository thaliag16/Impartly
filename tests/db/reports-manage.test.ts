// Run 57: managing reports (Thalia, 2026-12-07: on paid, any number of reports, each with
// its own newsletters and its own delivery time; free is one report with up to 3
// newsletters). On real Postgres with the migrations: the server-only functions the
// /reports screen calls (reports_update, reports_set_feeds, reports_delete), and the reset
// of the scheduled pull when a change moves a user's latest delivery, so a delivery that
// already passed before the change is never pulled late (the rule the settings screen
// already follows).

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

const code = (e: unknown) => (e as { code?: string }).code;

describe.skipIf(!databaseUrl)("managing reports, on real Postgres", () => {
  let db: TestDatabase;
  let store: ScheduleStore;
  const q = (sql: string, params?: unknown[]) => db.admin.query(sql, params);
  const svc = (sql: string, params: unknown[]) => as(db.admin, { kind: "service" }, (s) => s(sql, params));

  const newUser = async (tier: "free" | "paid") => {
    const id = randomUUID();
    await q("insert into auth.users (id) values ($1)", [id]);
    await q("insert into public.account_tiers (user_id, tier) values ($1, $2)", [id, tier]);
    await q("insert into public.user_settings (user_id, delivery_time, timezone) values ($1, '07:00', 'UTC')", [id]);
    return id;
  };
  const addFeed = async (userId: string, n: number, included = true) =>
    (
      await q(
        "insert into public.web_feeds (user_id, feed_url, feed_format, title, included) values ($1, $2, 'rss', $3, $4) returning id",
        [userId, `https://feed${n}.invented.example/rss`, `Invented ${n}`, included],
      )
    ).rows[0].id as string;
  const createReport = async (userId: string, name: string, time: string, tz = "UTC") =>
    (await svc("select public.reports_create($1, $2, $3, $4) as id", [userId, name, time, tz])).rows[0].id as string;
  const firstReport = async (userId: string) =>
    (await q("select id from public.reports where user_id = $1 order by created_at, id limit 1", [userId])).rows[0]
      .id as string;
  const update = async (userId: string, reportId: string, name: string, time: string, tz = "UTC") =>
    (await svc("select public.reports_update($1, $2, $3, $4, $5) as ok", [userId, reportId, name, time, tz])).rows[0]
      .ok as boolean;
  const setFeeds = (userId: string, reportId: string, feedIds: string[]) =>
    svc("select public.reports_set_feeds($1, $2, $3::uuid[])", [userId, reportId, feedIds]);
  const remove = async (userId: string, reportId: string) =>
    (await svc("select public.reports_delete($1, $2) as ok", [userId, reportId])).rows[0].ok as boolean;
  const report = async (reportId: string) => {
    const r = await q(
      `select r.name, to_char(r.delivery_time, 'HH24:MI') as time, r.timezone,
              coalesce(array_agg(f.title order by f.title) filter (where f.id is not null), '{}') as feeds
       from public.reports r
       left join public.report_feeds rf on rf.report_id = r.id
       left join public.web_feeds f on f.id = rf.feed_id
       where r.id = $1
       group by r.id`,
      [reportId],
    );
    return r.rows[0] as { name: string; time: string; timezone: string; feeds: string[] } | undefined;
  };
  const included = async (feedId: string) =>
    (await q("select included from public.web_feeds where id = $1", [feedId])).rows[0].included as boolean;
  const atClock = async <T,>(now: string, fn: () => Promise<T>) => {
    await q("select set_config('impartly.now', $1, false)", [now]);
    try {
      return await fn();
    } finally {
      await q("select set_config('impartly.now', '', false)");
    }
  };
  const claim = (now: string, owner = randomUUID()) =>
    store.claimNext({ now: new Date(now), leadMinutes: 30, leaseSeconds: 120, owner });
  const due = async (now: string) => (await claim(now))?.dueFor.toISOString() ?? null;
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

  beforeEach(async () => {
    await q("delete from auth.users");
  });

  it("renames a report and moves its delivery time and timezone", async () => {
    const u = await newUser("paid");
    await addFeed(u, 1);
    const evening = await createReport(u, "Evening", "18:00");
    expect(await update(u, evening, "  Night owl  ", "22:15", "Asia/Tokyo")).toBe(true);
    expect(await report(evening)).toMatchObject({ name: "Night owl", time: "22:15", timezone: "Asia/Tokyo" });
  });

  it("changing the first report also changes the settings screen's delivery time", async () => {
    const u = await newUser("paid");
    await addFeed(u, 1);
    const first = await firstReport(u);
    expect(await update(u, first, "Morning", "06:30", "Europe/London")).toBe(true);
    const s = await q(
      "select to_char(delivery_time, 'HH24:MI') as t, timezone from public.user_settings where user_id = $1",
      [u],
    );
    expect([s.rows[0].t, s.rows[0].timezone]).toEqual(["06:30", "Europe/London"]);
    expect(await report(first)).toMatchObject({ name: "Morning", time: "06:30", timezone: "Europe/London" });
  });

  it("another user's report is left alone; names and zones are checked", async () => {
    const a = await newUser("paid");
    const b = await newUser("paid");
    const ofB = await createReport(b, "B's", "18:00");
    expect(await update(a, ofB, "Taken", "05:00")).toBe(false);
    expect(await remove(a, ofB)).toBe(false);
    await expect(setFeeds(a, ofB, [])).rejects.toSatisfy((e) => code(e) === "22023");
    expect(await report(ofB)).toMatchObject({ name: "B's", time: "18:00" });
    await expect(update(b, ofB, "   ", "05:00")).rejects.toBeTruthy();
    await expect(update(b, ofB, "x".repeat(61), "05:00")).rejects.toBeTruthy();
    await expect(update(b, ofB, "Ok", "05:00", "Mars/Olympus")).rejects.toBeTruthy();
  });

  it("picking a report's newsletters puts those in, takes the rest out, and switches off any left in no report", async () => {
    const u = await newUser("paid");
    const one = await addFeed(u, 1);
    const two = await addFeed(u, 2);
    const off = await addFeed(u, 3, false);
    const first = await firstReport(u);
    const evening = await createReport(u, "Evening", "18:00");

    // Two goes to the evening too (a newsletter may be in more than one report), and the
    // switched-off one is switched on by being picked.
    await setFeeds(u, evening, [two, off]);
    expect((await report(evening))?.feeds).toEqual(["Invented 2", "Invented 3"]);
    expect((await report(first))?.feeds).toEqual(["Invented 1", "Invented 2"]);
    expect(await included(off)).toBe(true);

    // Taking One out of the first report leaves it in none: it is switched off. Two stays
    // on, in the evening.
    await setFeeds(u, first, []);
    expect((await report(first))?.feeds).toEqual([]);
    expect(await included(one)).toBe(false);
    expect(await included(two)).toBe(true);
  });

  it("a newsletter that is not the user's is refused and nothing changes", async () => {
    const a = await newUser("paid");
    const b = await newUser("paid");
    const mine = await addFeed(a, 1);
    const theirs = await addFeed(b, 2);
    const first = await firstReport(a);
    await expect(setFeeds(a, first, [mine, theirs])).rejects.toSatisfy((e) => code(e) === "22023");
    expect((await report(first))?.feeds).toEqual(["Invented 1"]);
  });

  it("free: picking a 4th newsletter for the one report is refused with IMP01 and nothing changes", async () => {
    const u = await newUser("free");
    const ids = [await addFeed(u, 1), await addFeed(u, 2), await addFeed(u, 3), await addFeed(u, 4, false)];
    const first = await firstReport(u);
    await expect(setFeeds(u, first, ids)).rejects.toSatisfy((e) => code(e) === "IMP01");
    expect((await report(first))?.feeds).toEqual(["Invented 1", "Invented 2", "Invented 3"]);
    expect(await included(ids[3])).toBe(false);
    // Swapping one for another stays within 3.
    await setFeeds(u, first, [ids[0], ids[1], ids[3]]);
    expect((await report(first))?.feeds).toEqual(["Invented 1", "Invented 2", "Invented 4"]);
    expect(await included(ids[2])).toBe(false);
  });

  it("deleting a report moves its newsletters that are in no other report to the first; the first cannot be deleted", async () => {
    const u = await newUser("paid");
    const one = await addFeed(u, 1);
    const two = await addFeed(u, 2);
    const first = await firstReport(u);
    const evening = await createReport(u, "Evening", "18:00");
    await setFeeds(u, evening, [one, two]);
    await setFeeds(u, first, [one]);
    expect(await remove(u, evening)).toBe(true);
    expect(await report(evening)).toBeUndefined();
    expect((await report(first))?.feeds).toEqual(["Invented 1", "Invented 2"]);
    expect(await included(two)).toBe(true);
    expect(await remove(u, first)).toBe(false);
    expect(await report(first)).toBeDefined();
  });

  it("moving a report to a time that already passed today does not pull for it late", async () => {
    const u = await newUser("paid");
    const feed = await addFeed(u, 1);
    const evening = await createReport(u, "Evening", "18:00");
    await setFeeds(u, evening, [feed, await addFeed(u, 2)]);
    expect(await pullAt("2026-11-24T06:30:00Z")).toBe("2026-11-24T07:00:00.000Z");
    // At noon the evening report moves to 09:00: that delivery passed before the change.
    await atClock("2026-11-24T12:00:00Z", () => update(u, evening, "Evening", "09:00"));
    expect(await due("2026-11-24T12:05:00Z")).toBeNull();
    expect(await pullAt("2026-11-25T06:30:00Z")).toBe("2026-11-25T07:00:00.000Z");
    expect(await pullAt("2026-11-25T08:30:00Z")).toBe("2026-11-25T09:00:00.000Z");
  });

  it("moving a report to a time still ahead today keeps that delivery", async () => {
    const u = await newUser("paid");
    await addFeed(u, 1);
    const evening = await createReport(u, "Evening", "18:00");
    await setFeeds(u, evening, [await addFeed(u, 2)]);
    expect(await pullAt("2026-11-24T06:30:00Z")).toBe("2026-11-24T07:00:00.000Z");
    await atClock("2026-11-24T12:00:00Z", () => update(u, evening, "Evening", "13:00"));
    expect(await pullAt("2026-11-24T12:30:00Z")).toBe("2026-11-24T13:00:00.000Z");
  });

  it("filling an empty report whose time already passed today does not pull for it late", async () => {
    const u = await newUser("paid");
    await addFeed(u, 1);
    const brunch = await createReport(u, "Brunch", "09:00");
    const feed = await addFeed(u, 2);
    await setFeeds(u, await firstReport(u), [await firstFeed(u)]);
    expect(await pullAt("2026-11-24T06:30:00Z")).toBe("2026-11-24T07:00:00.000Z");
    await atClock("2026-11-24T12:00:00Z", () => setFeeds(u, brunch, [feed]));
    expect(await due("2026-11-24T12:05:00Z")).toBeNull();
    expect(await pullAt("2026-11-25T06:30:00Z")).toBe("2026-11-25T07:00:00.000Z");
    expect(await pullAt("2026-11-25T08:30:00Z")).toBe("2026-11-25T09:00:00.000Z");
  });

  it("the three functions are server only", async () => {
    const u = await newUser("paid");
    await addFeed(u, 1);
    const first = await firstReport(u);
    for (const sql of [
      "select public.reports_update($1, $2, 'x', '07:00', 'UTC')",
      "select public.reports_set_feeds($1, $2, '{}'::uuid[])",
      "select public.reports_delete($1, $2)",
    ]) {
      await expect(as(db.admin, { kind: "user", id: u }, (s) => s(sql, [u, first]))).rejects.toSatisfy(
        (e) => code(e) === "42501",
      );
    }
  });

  const firstFeed = async (userId: string) =>
    (await q("select id from public.web_feeds where user_id = $1 order by feed_url limit 1", [userId])).rows[0]
      .id as string;
});

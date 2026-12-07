// Run 54: reports (Thalia, 2026-12-07: free is one report with up to 3 newsletters; paid
// is any number of reports, each with its own newsletters and its own delivery time). On
// real Postgres with the migrations: every user with newsletters has a first report, kept
// in step with the picker (switching a newsletter on or off) and the delivery settings
// screen until the app manages reports itself (runs 55 to 57); free accounts get one
// report, paid any number.

import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, createTestDatabase, databaseUrl, type TestDatabase } from "./harness";

describe.skipIf(!databaseUrl)("reports on real Postgres", () => {
  let db: TestDatabase;
  const newUser = async (tier?: "free" | "paid") => {
    const id = randomUUID();
    await db.admin.query("insert into auth.users (id) values ($1)", [id]);
    if (tier) await db.admin.query("insert into public.account_tiers (user_id, tier) values ($1, $2)", [id, tier]);
    return id;
  };
  const service = <T>(sql: string, params: unknown[]) =>
    as(db.admin, { kind: "service" }, (q) => q(sql, params)).then((r) => r.rows as T[]);
  const subscribe = async (userId: string, n: number) =>
    (
      await service<{ r: { id: string } }>("select public.feeds_subscribe($1, $2, 'rss', $3, null, null) as r", [
        userId,
        `https://news${n}.invented.example/rss`,
        `Invented ${n}`,
      ])
    )[0].r.id;
  const setIncluded = (userId: string, feedId: string, on: boolean) =>
    service("select public.feeds_set_included($1, $2, $3)", [userId, feedId, on]);
  const reports = async (userId: string) =>
    (
      await db.admin.query(
        `select r.id, r.name, to_char(r.delivery_time, 'HH24:MI') as time, r.timezone,
                coalesce(array_agg(f.title order by f.title) filter (where f.id is not null), '{}') as feeds
         from public.reports r
         left join public.report_feeds rf on rf.report_id = r.id
         left join public.web_feeds f on f.id = rf.feed_id
         where r.user_id = $1 group by r.id order by r.created_at, r.id`,
        [userId],
      )
    ).rows as { id: string; name: string; time: string; timezone: string; feeds: string[] }[];
  const createReport = (userId: string, name: string, time = "18:00", tz = "Europe/London") =>
    service<{ id: string }>("select public.reports_create($1, $2, $3, $4) as id", [userId, name, time, tz]).then(
      (r) => r[0].id,
    );
  const code = (e: unknown) => (e as { code?: string }).code;

  beforeAll(async () => {
    db = await createTestDatabase();
  }, 60_000);

  afterAll(async () => {
    await db?.close();
  });

  it("picking a first newsletter makes the first report, at the delivery time already set", async () => {
    const u = await newUser();
    await db.admin.query(
      "insert into public.user_settings (user_id, delivery_time, timezone) values ($1, '06:30', 'America/Los_Angeles')",
      [u],
    );
    await subscribe(u, 1);
    await subscribe(u, 2);
    expect(await reports(u)).toEqual([
      expect.objectContaining({
        name: "My briefing",
        time: "06:30",
        timezone: "America/Los_Angeles",
        feeds: ["Invented 1", "Invented 2"],
      }),
    ]);
  });

  it("with no settings row, the first report uses the schedule's defaults (07:00 UTC)", async () => {
    const u = await newUser();
    await subscribe(u, 1);
    expect(await reports(u)).toEqual([expect.objectContaining({ time: "07:00", timezone: "UTC", feeds: ["Invented 1"] })]);
  });

  it("switching a newsletter off takes it out of every report; on puts it back in the first; removing it drops it", async () => {
    const u = await newUser("paid");
    const one = await subscribe(u, 1);
    const two = await subscribe(u, 2);
    await setIncluded(u, one, false);
    expect((await reports(u))[0].feeds).toEqual(["Invented 2"]);
    await setIncluded(u, one, true);
    expect((await reports(u))[0].feeds).toEqual(["Invented 1", "Invented 2"]);
    await service("select public.feeds_remove($1, $2)", [u, two]);
    expect((await reports(u))[0].feeds).toEqual(["Invented 1"]);
  });

  it("a newsletter already in another report is not also put in the first when switched on again", async () => {
    const u = await newUser("paid");
    const one = await subscribe(u, 1);
    const evening = await createReport(u, "Evening");
    await db.admin.query("delete from public.report_feeds where feed_id = $1", [one]);
    await db.admin.query("insert into public.report_feeds (report_id, feed_id, user_id) values ($1, $2, $3)", [
      evening,
      one,
      u,
    ]);
    await setIncluded(u, one, true);
    const [first, second] = await reports(u);
    expect(first.feeds).toEqual([]);
    expect(second).toEqual(
      expect.objectContaining({ name: "Evening", time: "18:00", timezone: "Europe/London", feeds: ["Invented 1"] }),
    );
  });

  it("changing the delivery time or timezone on the settings screen moves the first report only", async () => {
    const u = await newUser("paid");
    await db.admin.query("insert into public.user_settings (user_id) values ($1)", [u]);
    await subscribe(u, 1);
    await createReport(u, "Evening");
    await db.admin.query(
      "update public.user_settings set delivery_time = '05:45', timezone = 'Asia/Tokyo' where user_id = $1",
      [u],
    );
    const [first, second] = await reports(u);
    expect([first.time, first.timezone]).toEqual(["05:45", "Asia/Tokyo"]);
    expect([second.time, second.timezone]).toEqual(["18:00", "Europe/London"]);
  });

  it("free: one report; a second is refused with IMP01", async () => {
    for (const tier of [undefined, "free"] as const) {
      const u = await newUser(tier);
      await createReport(u, "Morning");
      await expect(createReport(u, "Evening")).rejects.toSatisfy((e) => code(e) === "IMP01");
      // Picking newsletters on free fills that one report; it never makes another.
      await subscribe(u, 1);
      expect((await reports(u)).map((r) => [r.name, r.feeds])).toEqual([["Morning", ["Invented 1"]]]);
    }
  });

  it("paid: any number of reports, each with its own delivery time", async () => {
    const u = await newUser("paid");
    for (const [name, time] of [
      ["Morning", "07:00"],
      ["Lunch", "12:30"],
      ["Evening", "18:00"],
      ["Weekend", "09:00"],
    ]) {
      await createReport(u, name, time);
    }
    expect((await reports(u)).map((r) => [r.name, r.time])).toEqual([
      ["Morning", "07:00"],
      ["Lunch", "12:30"],
      ["Evening", "18:00"],
      ["Weekend", "09:00"],
    ]);
  });

  it("two first newsletters picked at the same moment make one report, not two", async () => {
    const u = await newUser();
    const clients = await Promise.all([1, 2].map(() => db.connect()));
    try {
      await Promise.all(
        clients.map((c, i) =>
          as(c, { kind: "service" }, (q) =>
            q("select public.feeds_subscribe($1, $2, 'rss', 'x', null, null)", [u, `https://same${i}.invented.example/rss`]),
          ),
        ),
      );
    } finally {
      await Promise.all(clients.map((c) => c.end()));
    }
    const all = await reports(u);
    expect(all).toHaveLength(1);
    expect(all[0].feeds).toHaveLength(2);
  });

  it("a report name is 1 to 60 characters, the timezone must exist, and reports_create is server only", async () => {
    const u = await newUser("paid");
    await expect(createReport(u, "")).rejects.toBeTruthy();
    await expect(createReport(u, "x".repeat(61))).rejects.toBeTruthy();
    await expect(createReport(u, "Ok", "07:00", "Mars/Olympus")).rejects.toBeTruthy();
    const asUser = as(db.admin, { kind: "user", id: u }, (q) =>
      q("select public.reports_create($1, 'Mine', '07:00', 'UTC')", [u]),
    );
    await expect(asUser).rejects.toSatisfy((e) => code(e) === "42501");
  });

  it("a report cannot hold another user's newsletter", async () => {
    const a = await newUser();
    const b = await newUser();
    const feedOfA = await subscribe(a, 1);
    const reportOfB = await createReport(b, "B's");
    await expect(
      db.admin.query("insert into public.report_feeds (report_id, feed_id, user_id) values ($1, $2, $3)", [
        reportOfB,
        feedOfA,
        b,
      ]),
    ).rejects.toBeTruthy();
    await expect(
      db.admin.query("insert into public.report_feeds (report_id, feed_id, user_id) values ($1, $2, $3)", [
        reportOfB,
        feedOfA,
        a,
      ]),
    ).rejects.toBeTruthy();
  });

  it("the backfill gives each existing user one report with the newsletters they have on, and is safe to run twice", async () => {
    const u = await newUser();
    await db.admin.query(
      "insert into public.user_settings (user_id, delivery_time, timezone) values ($1, '08:15', 'Europe/Paris')",
      [u],
    );
    const one = await subscribe(u, 1);
    await subscribe(u, 2);
    await setIncluded(u, one, false);
    // As before this migration: no reports at all.
    await db.admin.query("delete from public.reports where user_id = $1", [u]);
    await db.admin.query("select private.reports_backfill()");
    await db.admin.query("select private.reports_backfill()");
    expect(await reports(u)).toEqual([
      expect.objectContaining({ name: "My briefing", time: "08:15", timezone: "Europe/Paris", feeds: ["Invented 2"] }),
    ]);
  });
});

// Run 53: tiers (Thalia, 2026-12-07: free is one report with up to 3 newsletters; one paid
// tier with no limits; the tier is set by hand). On real Postgres with the migrations:
// account_tiers is read-own and written by nobody but the project owner, and the free limit
// of 3 switched-on newsletters is enforced inside the server-only feed functions, so no
// client can get around it.

import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, attempt, createTestDatabase, databaseUrl, type TestDatabase } from "./harness";

describe.skipIf(!databaseUrl)("account tiers and the free limit on real Postgres", () => {
  let db: TestDatabase;
  const newUser = async (tier?: "free" | "paid") => {
    const id = randomUUID();
    await db.admin.query("insert into auth.users (id) values ($1)", [id]);
    if (tier) await db.admin.query("insert into public.account_tiers (user_id, tier) values ($1, $2)", [id, tier]);
    return id;
  };
  const service = <T>(sql: string, params: unknown[]) =>
    as(db.admin, { kind: "service" }, (q) => q(sql, params)).then((r) => r.rows[0] as T);
  const subscribe = (userId: string, n: number) =>
    service<{ r: { id: string; inserted: boolean } }>(
      "select public.feeds_subscribe($1, $2, 'rss', $3, null, null) as r",
      [userId, `https://news${n}.invented.example/rss`, `Invented ${n}`],
    ).then((x) => x.r);
  const setIncluded = (userId: string, feedId: string, on: boolean) =>
    service<{ r: boolean }>("select public.feeds_set_included($1, $2, $3) as r", [userId, feedId, on]).then((x) => x.r);
  const included = async (userId: string) =>
    Number((await db.admin.query("select count(*) from public.web_feeds where user_id = $1 and included", [userId])).rows[0].count);
  const code = (e: unknown) => (e as { code?: string }).code;

  beforeAll(async () => {
    db = await createTestDatabase();
  }, 60_000);

  afterAll(async () => {
    await db?.close();
  });

  it("free (no row, or 'free'): up to 3 newsletters on; a 4th is refused with IMP01", async () => {
    for (const tier of [undefined, "free"] as const) {
      const u = await newUser(tier);
      for (const n of [1, 2, 3]) await subscribe(u, n);
      await expect(subscribe(u, 4)).rejects.toSatisfy((e) => code(e) === "IMP01");
      expect(await included(u)).toBe(3);
    }
  });

  it("free: picking one already on again is not a 4th; switching one off makes room", async () => {
    const u = await newUser();
    const feeds = [];
    for (const n of [1, 2, 3]) feeds.push(await subscribe(u, n));
    expect((await subscribe(u, 2)).inserted).toBe(false);
    expect(await setIncluded(u, feeds[0].id, false)).toBe(true);
    const fourth = await subscribe(u, 4);
    expect(await included(u)).toBe(3);
    // Switching the first back on would make 4.
    await expect(setIncluded(u, feeds[0].id, true)).rejects.toSatisfy((e) => code(e) === "IMP01");
    // Switching one that is already on, on again, is fine.
    expect(await setIncluded(u, fourth.id, true)).toBe(true);
    // Re-picking a switched-off one at 3 is refused too.
    await expect(subscribe(u, 1)).rejects.toSatisfy((e) => code(e) === "IMP01");
  });

  it("paid: no limit", async () => {
    const u = await newUser("paid");
    for (const n of [1, 2, 3, 4, 5, 6]) await subscribe(u, n);
    expect(await included(u)).toBe(6);
  });

  it("many adds at once, each on its own connection, never pass the free limit", async () => {
    const u = await newUser();
    const clients = await Promise.all([1, 2, 3, 4, 5, 6, 7, 8].map(() => db.connect()));
    try {
      const results = await Promise.allSettled(
        clients.map((c, i) =>
          as(c, { kind: "service" }, (q) =>
            q("select public.feeds_subscribe($1, $2, 'rss', 'x', null, null)", [u, `https://many${i}.invented.example/rss`]),
          ),
        ),
      );
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(3);
      expect(results.filter((r) => r.status === "rejected").every((r) => code((r as PromiseRejectedResult).reason) === "IMP01")).toBe(true);
      expect(await included(u)).toBe(3);
    } finally {
      await Promise.all(clients.map((c) => c.end()));
    }
  });

  it("users read only their own tier and cannot set it", async () => {
    const a = await newUser("paid");
    const b = await newUser("free");
    const own = await attempt(db.admin, { kind: "user", id: a }, "select tier from public.account_tiers");
    expect(own.error).toBeNull();
    expect(own.rows).toEqual([{ tier: "paid" }]);
    const upgrade = await attempt(db.admin, { kind: "user", id: b }, "update public.account_tiers set tier = 'paid'");
    expect(upgrade.rowCount ?? 0).toBe(0);
    const insert = await attempt(db.admin, { kind: "user", id: b }, "insert into public.account_tiers (user_id, tier) values ($1, 'paid')", [b]);
    expect(insert.error).not.toBeNull();
    const anon = await attempt(db.admin, { kind: "anon" }, "select tier from public.account_tiers");
    expect(anon.rows ?? []).toEqual([]);
    expect(
      (await db.admin.query("select tier from public.account_tiers where user_id = $1", [b])).rows,
    ).toEqual([{ tier: "free" }]);
  });

  it("only 'free' and 'paid' are tiers", async () => {
    const u = await newUser();
    await expect(db.admin.query("insert into public.account_tiers (user_id, tier) values ($1, 'gold')", [u])).rejects.toThrow();
  });
});

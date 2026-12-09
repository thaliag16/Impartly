// Run 58: mail senders count toward the free limit (Thalia, 2026-12-07: free is one report
// with up to 3 sources). On real Postgres with the migrations: on free, switched-on web
// newsletters plus switched-on mail senders (newsletter_sources, from the optional Gmail
// connection) are at most 3. A sender the pull discovers while the user is at the limit is
// added switched off instead of failing the pull; switching a sender on over the limit is
// refused with IMP01, as for newsletters. Paid has no limit.

import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { as, createTestDatabase, databaseUrl, type TestDatabase } from "./harness";

const code = (e: unknown) => (e as { code?: string }).code;

describe.skipIf(!databaseUrl)("mail senders and the free limit, on real Postgres", () => {
  let db: TestDatabase;
  const q = (sql: string, params?: unknown[]) => db.admin.query(sql, params);
  const svc = (sql: string, params: unknown[]) => as(db.admin, { kind: "service" }, (s) => s(sql, params));

  const newUser = async (tier?: "free" | "paid") => {
    const id = randomUUID();
    await q("insert into auth.users (id) values ($1)", [id]);
    if (tier) await q("insert into public.account_tiers (user_id, tier) values ($1, $2)", [id, tier]);
    return id;
  };
  const subscribe = async (userId: string, n: number) =>
    (
      await svc("select public.feeds_subscribe($1, $2, 'rss', $3, null, null) as r", [
        userId,
        `https://news${n}.invented.example/rss`,
        `Invented ${n}`,
      ])
    ).rows[0].r as { id: string };
  /** What the pull does with newly seen senders. */
  const discover = (userId: string, ...ns: number[]) =>
    svc("select public.pipeline_add_sources($1, $2::jsonb) as added", [
      userId,
      JSON.stringify(ns.map((n) => ({ address: `news@sender${n}.invented.example`, name: `Sender ${n}` }))),
    ]);
  const senders = async (userId: string) =>
    (
      await q("select sender_address, included from public.newsletter_sources where user_id = $1 order by sender_address", [
        userId,
      ])
    ).rows.map((r) => `${r.sender_address.split("@")[1].split(".")[0]}:${r.included ? "on" : "off"}`);
  /** The user switching a sender on or off themselves (RLS lets them update their own rows). */
  const setSender = (userId: string, n: number, on: boolean) =>
    as(db.admin, { kind: "user", id: userId }, (s) =>
      s("update public.newsletter_sources set included = $2 where sender_address = $1", [
        `news@sender${n}.invented.example`,
        on,
      ]),
    );

  beforeAll(async () => {
    db = await createTestDatabase();
  }, 60_000);

  afterAll(async () => {
    await db?.close();
  });

  beforeEach(async () => {
    await q("delete from auth.users");
  });

  it("free: a sender discovered while 3 sources are on is added switched off", async () => {
    const u = await newUser();
    for (const n of [1, 2]) await subscribe(u, n);
    await discover(u, 1, 2);
    expect(await senders(u)).toEqual(["sender1:on", "sender2:off"]);
  });

  it("free: switched-on mail senders leave less room for web newsletters", async () => {
    const u = await newUser("free");
    await discover(u, 1);
    await subscribe(u, 1);
    await subscribe(u, 2);
    await expect(subscribe(u, 3)).rejects.toSatisfy((e) => code(e) === "IMP01");
  });

  it("free: switching a sender on over the limit is refused; switching one off makes room", async () => {
    const u = await newUser();
    await discover(u, 1, 2, 3, 4);
    expect(await senders(u)).toEqual(["sender1:on", "sender2:on", "sender3:on", "sender4:off"]);
    await expect(setSender(u, 4, true)).rejects.toSatisfy((e) => code(e) === "IMP01");
    await setSender(u, 1, false);
    await setSender(u, 4, true);
    expect(await senders(u)).toEqual(["sender1:off", "sender2:on", "sender3:on", "sender4:on"]);
    // Changing something else on a sender that is on is not a new one.
    await as(db.admin, { kind: "user", id: u }, (s) =>
      s("update public.newsletter_sources set display_name = 'Renamed' where sender_address = $1", ["news@sender2.invented.example"]),
    );
  });

  it("free: picking a report's newsletters counts the mail senders too", async () => {
    const u = await newUser();
    const a = await subscribe(u, 1);
    await discover(u, 1, 2);
    const b = (
      await q(
        "insert into public.web_feeds (user_id, feed_url, feed_format, title, included) values ($1, 'https://x.invented.example/rss', 'rss', 'X', false) returning id",
        [u],
      )
    ).rows[0].id as string;
    const report = (await q("select id from public.reports where user_id = $1", [u])).rows[0].id as string;
    await expect(svc("select public.reports_set_feeds($1, $2, $3::uuid[])", [u, report, [a.id, b]])).rejects.toSatisfy(
      (e) => code(e) === "IMP01",
    );
  });

  it("free: two pulls discovering senders at the same moment never pass 3", async () => {
    const u = await newUser();
    await subscribe(u, 1);
    await subscribe(u, 2);
    const clients = await Promise.all([1, 2].map(() => db.connect()));
    try {
      await Promise.all(
        clients.map((c, i) =>
          as(c, { kind: "service" }, (s) =>
            s("select public.pipeline_add_sources($1, $2::jsonb)", [
              u,
              JSON.stringify([{ address: `news@sender${i + 1}.invented.example`, name: "x" }]),
            ]),
          ),
        ),
      );
    } finally {
      await Promise.all(clients.map((c) => c.end()));
    }
    expect((await senders(u)).filter((s) => s.endsWith(":on"))).toHaveLength(1);
  });

  it("paid: no limit on senders", async () => {
    const u = await newUser("paid");
    for (const n of [1, 2, 3]) await subscribe(u, n);
    await discover(u, 1, 2);
    expect(await senders(u)).toEqual(["sender1:on", "sender2:on"]);
    await subscribe(u, 4);
  });
  it("summaries skip mail from a switched-off sender, matching the address in any case (run 60)", async () => {
    // The pull stores the issue before it adds the sender, so a free account's 4th sender's
    // first issue is stored; it must not be summarized (it costs money and would play).
    const u = await newUser("free");
    for (const n of [1, 2]) await subscribe(u, n);
    await discover(u, 1, 2); // sender1 on, sender2 off (3 sources on already)
    await discover(u, 3); // also off
    await setSender(u, 1, true);
    const conn = (
      await q(
        "insert into public.mail_connections (user_id, provider, account_address, token_secret_id) values ($1, 'gmail', 'me@invented.example', $2) returning id",
        [u, randomUUID()],
      )
    ).rows[0].id as string;
    const save = (key: string, from: string) =>
      svc("select public.pipeline_save_newsletter($1, $2, $3, $4, null, 's', now(), 'body') as r", [u, conn, key, from]);
    await save("on", "news@sender1.invented.example");
    await save("off", "NEWS@Sender2.invented.example");
    await save("unknown", "news@unlisted.invented.example");
    const pending = (
      await svc("select public.pipeline_pending_summaries($1, 'brief', now() - interval '1 hour', 10) as r", [u])
    ).rows[0].r as { sender_address: string }[];
    expect(pending.map((n) => n.sender_address.toLowerCase()).sort()).toEqual([
      "news@sender1.invented.example",
      "news@unlisted.invented.example",
    ]);
  });
});

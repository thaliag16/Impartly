// Daily caps on paid calls, on real Postgres (supabase/migrations/*_daily_spend_caps.sql):
// per person and across the whole app, so many accounts together cannot run up the bill.
// The pipeline asks for each summary before it calls the model, and never calls it when the
// answer is no, or when the count cannot be read. Invented data; no model is called.

import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Rpc } from "../../lib/mail";
import { createRpcPipelineStore, runPipelineForUser, type PipelineSchedule, type PipelineStore } from "../../lib/pipeline";
import type { SummaryProvider } from "../../lib/summarizer/types";
import { as, attempt, createTestDatabase, databaseUrl, type TestDatabase } from "./harness";

type Taken = { allowed: boolean; used: number };

describe.skipIf(!databaseUrl)("daily spend caps on real Postgres", () => {
  let db: TestDatabase;
  let rpc: Rpc;
  let store: PipelineStore;

  const newUser = async () => {
    const id = randomUUID();
    await db.admin.query("insert into auth.users (id) values ($1)", [id]);
    return id;
  };
  const take = async (fn: "answer_take" | "summary_take", userId: string, cap: number, total: number) =>
    (await rpc(fn, { p_user_id: userId, p_cap: cap, p_total_cap: total })) as Taken;

  beforeAll(async () => {
    db = await createTestDatabase();
    rpc = async (fn, args) => {
      const names = Object.keys(args);
      const sql = `select public.${fn}(${names.map((n, i) => `${n} => $${i + 1}`).join(", ")}) as result`;
      const values = names.map((n) => args[n]);
      return (await as(db.admin, { kind: "service" }, (q) => q(sql, values))).rows[0].result;
    };
    store = createRpcPipelineStore(rpc);
  }, 60_000);

  // Each test starts with nothing used today across the app.
  beforeEach(async () => {
    await db.admin.query("update private.paid_call_totals set calls = 0");
  });

  afterAll(async () => {
    await db?.close();
  });

  for (const fn of ["answer_take", "summary_take"] as const) {
    describe(fn, () => {
      it("stops one person at their own cap, without using up anyone else's", async () => {
        const [a, b] = [await newUser(), await newUser()];
        expect(await take(fn, a, 2, 100)).toEqual({ allowed: true, used: 1 });
        expect(await take(fn, a, 2, 100)).toEqual({ allowed: true, used: 2 });
        expect(await take(fn, a, 2, 100)).toEqual({ allowed: false, used: 2 });
        expect(await take(fn, b, 2, 100)).toEqual({ allowed: true, used: 1 });
      });

      it("stops everyone at the app-wide cap, however many accounts there are", async () => {
        const results: Taken[] = [];
        for (let i = 0; i < 5; i++) results.push(await take(fn, await newUser(), 10, 3));
        expect(results.map((r) => r.allowed)).toEqual([true, true, true, false, false]);
        // A refusal is not counted against the person.
        expect(results[4].used).toBe(0);
      });

      it("a refusal at a person's own cap does not use up the app-wide allowance", async () => {
        const [a, b] = [await newUser(), await newUser()];
        for (let i = 0; i < 6; i++) await take(fn, a, 1, 2);
        expect((await take(fn, b, 1, 2)).allowed).toBe(true);
      });

      it("calls at the same moment never pass the app-wide cap", async () => {
        // A connection each: one shared connection would run them one after the other.
        const callers: { user: string; client: Awaited<ReturnType<TestDatabase["connect"]>> }[] = [];
        for (let i = 0; i < 8; i++) callers.push({ user: await newUser(), client: await db.connect() });
        const results = await Promise.all(
          callers.map(({ user, client }) =>
            as(client, { kind: "service" }, async (q) => (await q(`select public.${fn}($1, 5, 5) as r`, [user])).rows[0].r as Taken),
          ),
        );
        expect(results.filter((r) => r.allowed)).toHaveLength(5);
        const total = await db.admin.query("select calls from private.paid_call_totals where day = (now() at time zone 'utc')::date and calls > 0");
        expect(total.rows).toEqual([{ calls: 5 }]);
      });

      it("a cap of 0 turns it off, and yesterday's calls do not count today", async () => {
        const a = await newUser();
        expect((await take(fn, a, 0, 10)).allowed).toBe(false);
        expect((await take(fn, a, 10, 0)).allowed).toBe(false);
        const kind = fn === "answer_take" ? "answer" : "summary";
        await db.admin.query(
          `insert into private.paid_call_totals (day, kind, calls)
           values ((now() at time zone 'utc')::date - 1, $1, 99) on conflict (day, kind) do update set calls = 99`,
          [kind],
        );
        expect((await take(fn, a, 10, 1)).allowed).toBe(true);
        expect((await take(fn, a, 10, 1)).allowed).toBe(false);
      });

      it("is server-only, and refuses missing caps", async () => {
        const a = await newUser();
        for (const actor of [{ kind: "anon" as const }, { kind: "user" as const, id: a }]) {
          expect((await attempt(db.admin, actor, `select public.${fn}($1, 100, 100)`, [a])).error).not.toBeNull();
          for (const table of ["paid_call_totals", "summary_user_days"]) {
            expect((await attempt(db.admin, actor, `select * from private.${table}`)).error).not.toBeNull();
          }
        }
        await expect(rpc(fn, { p_user_id: a, p_cap: 5, p_total_cap: null })).rejects.toThrow();
        await expect(rpc(fn, { p_user_id: a, p_cap: null, p_total_cap: 5 })).rejects.toThrow();
      });
    });
  }

  it("answers and summaries have separate app-wide allowances", async () => {
    const a = await newUser();
    expect((await take("answer_take", a, 5, 1)).allowed).toBe(true);
    expect((await take("summary_take", a, 5, 1)).allowed).toBe(true);
  });

  describe("the pipeline", () => {
    const setup = async (issues: number) => {
      const user = await newUser();
      const feed = (
        await db.admin.query(
          "insert into public.web_feeds (user_id, feed_url, feed_format, title, included) values ($1, $2, 'rss', 'Invented feed', true) returning id",
          [user, `https://feeds.example/${randomUUID()}.xml`],
        )
      ).rows[0].id as string;
      for (let i = 0; i < issues; i++) {
        await db.admin.query(
          `insert into public.newsletters (user_id, feed_id, provider_message_id, sender_address, subject, received_at, body_text)
           values ($1, $2, $3, 'invented.example', 'Invented issue', now(), $4)`,
          [user, feed, randomUUID(), `Invented text ${randomUUID()}`],
        );
      }
      return user;
    };
    const run = async (user: string, caps: { mine: number; total: number }, over: Partial<PipelineStore> = {}) => {
      let calls = 0;
      const summarizer: SummaryProvider = {
        async summarize() {
          calls++;
          return "An invented summary.";
        },
      };
      const schedule: PipelineSchedule = { cycleStart: new Date(Date.now() - 60_000), canStart: () => true };
      const result = await runPipelineForUser(user, {
        store: { ...store, ...over },
        summarizer,
        schedule,
        limits: { maxSummariesPerUserPerDay: caps.mine, maxSummariesPerDay: caps.total },
        sourceFor: (s) => ({
          kind: "web",
          id: s.kind === "web" ? s.feed.id : s.connection.id,
          pull: async () => ({ items: [], listed: 0, capped: false }),
        }),
      });
      return { calls, result };
    };

    it("stops calling the model at the person's daily cap, also on the next run", async () => {
      const user = await setup(4);
      const first = await run(user, { mine: 2, total: 100 });
      expect(first.calls).toBe(2);
      expect(first.result.summaries).toMatchObject({ created: 2, deferred: 2, failed: 0 });
      // Waiting for a new day, not for more time: the schedule must not keep retrying.
      expect(first.result.schedule?.summariesNotStarted).toBe(0);
      expect((await run(user, { mine: 2, total: 100 })).calls).toBe(0);
    });

    it("stops calling the model at the app-wide cap, across people", async () => {
      const [a, b] = [await setup(2), await setup(2)];
      expect((await run(a, { mine: 10, total: 3 })).calls).toBe(2);
      expect((await run(b, { mine: 10, total: 3 })).calls).toBe(1);
    });

    it("never calls the model when the count cannot be read, and leaves the work for a retry", async () => {
      const user = await setup(2);
      const broken = { takeSummary: () => Promise.reject(new Error("db down")) };
      const { calls, result } = await run(user, { mine: 10, total: 100 }, broken);
      expect(calls).toBe(0);
      expect(result.schedule?.summariesNotStarted).toBe(2);
    });
  });
});

// Run 47: the daily answer cap on real Postgres (supabase/migrations/*_answer_usage.sql).
// public.answer_take(user, cap) counts one spoken answer for today (UTC) if the user is
// under the cap, atomically, and is server-only. Users can read their own counts and
// nothing else, and cannot change them.

import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, attempt, createTestDatabase, databaseUrl, type TestDatabase } from "./harness";

describe.skipIf(!databaseUrl)("answer_usage and answer_take on real Postgres", () => {
  let db: TestDatabase;
  const newUser = async () => {
    const id = randomUUID();
    await db.admin.query("insert into auth.users (id) values ($1)", [id]);
    return id;
  };
  const take = async (userId: string, cap: number) =>
    (await as(db.admin, { kind: "service" }, (q) => q("select public.answer_take($1, $2) as r", [userId, cap]))).rows[0].r as {
      allowed: boolean;
      used: number;
    };

  beforeAll(async () => {
    db = await createTestDatabase();
  }, 60_000);

  afterAll(async () => {
    await db?.close();
  });

  it("allows answers up to the cap today, then refuses, and keeps users apart", async () => {
    const a = await newUser();
    const b = await newUser();
    expect(await take(a, 2)).toEqual({ allowed: true, used: 1 });
    expect(await take(a, 2)).toEqual({ allowed: true, used: 2 });
    expect(await take(a, 2)).toEqual({ allowed: false, used: 2 });
    expect(await take(a, 2)).toEqual({ allowed: false, used: 2 });
    expect(await take(b, 2)).toEqual({ allowed: true, used: 1 });
    // A raised cap lets more through the same day.
    expect(await take(a, 3)).toEqual({ allowed: true, used: 3 });
  });

  it("a cap of 0 refuses without counting; a new day starts again", async () => {
    const a = await newUser();
    expect(await take(a, 0)).toEqual({ allowed: false, used: 0 });
    await db.admin.query("insert into public.answer_usage (user_id, day, answers) values ($1, current_date - 1, 5)", [a]);
    expect(await take(a, 5)).toEqual({ allowed: true, used: 1 });
  });

  it("many answers at once never pass the cap", async () => {
    const a = await newUser();
    const results = await Promise.all(Array.from({ length: 8 }, () => take(a, 5)));
    expect(results.filter((r) => r.allowed)).toHaveLength(5);
    const rows = await db.admin.query("select answers from public.answer_usage where user_id = $1", [a]);
    expect(rows.rows).toEqual([{ answers: 5 }]);
  });

  it("is server-only, and users read only their own counts and cannot change them", async () => {
    const a = await newUser();
    const b = await newUser();
    await take(a, 5);
    for (const actor of [{ kind: "anon" as const }, { kind: "user" as const, id: a }]) {
      const r = await attempt(db.admin, actor, "select public.answer_take($1, 100)", [a]);
      expect(r.error, `${actor.kind} may not call answer_take`).not.toBeNull();
    }
    const own = await attempt(db.admin, { kind: "user", id: a }, "select answers from public.answer_usage");
    expect(own.error).toBeNull();
    expect(own.rows).toEqual([{ answers: 1 }]);
    const other = await attempt(db.admin, { kind: "user", id: b }, "select answers from public.answer_usage");
    expect(other.error).toBeNull();
    expect(other.rows).toEqual([]);
    const bump = await attempt(db.admin, { kind: "user", id: a }, "update public.answer_usage set answers = 0");
    expect(bump.rowCount).toBe(0);
    const insert = await attempt(db.admin, { kind: "user", id: a }, "insert into public.answer_usage (user_id, day, answers) values ($1, current_date + 1, 0)", [a]);
    expect(insert.error).not.toBeNull();
  });
});

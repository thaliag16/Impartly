// Every foreign key in public and private is backed by an index whose leading columns are
// the key's columns (polish iteration 10; the Supabase performance advisor's
// "unindexed foreign keys" lint). Without one, a delete of the parent row (an account,
// a feed, a report) scans the whole child table under a lock. A control proves the check
// catches a new unindexed key.

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, databaseUrl, type TestDatabase } from "./harness";

describe.skipIf(!databaseUrl)("foreign keys have indexes on real Postgres", () => {
  let db: TestDatabase;

  beforeAll(async () => {
    db = await createTestDatabase();
  }, 60_000);

  afterAll(async () => {
    await db?.close();
  });

  // A key counts as indexed when some index on the table starts with exactly its columns,
  // in any order (Postgres can use such an index for the referencing-row lookups).
  const unindexedKeys = async () =>
    (
      await db.admin.query(
        `select c.conrelid::regclass::text || ' (' ||
                string_agg(a.attname, ', ' order by k.ord) || ')' as key
         from pg_constraint c
         join pg_namespace n on n.oid = c.connamespace
         cross join lateral unnest(c.conkey) with ordinality as k(attnum, ord)
         join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.attnum
         where c.contype = 'f' and n.nspname in ('public', 'private')
           and not exists (
             select 1 from pg_index i
             where i.indrelid = c.conrelid
               and (select array_agg(x order by x) from unnest((i.indkey::int2[])[0:cardinality(c.conkey) - 1]) x)
                 = (select array_agg(x order by x) from unnest(c.conkey) x)
           )
         group by c.oid, c.conrelid
         order by 1`,
      )
    ).rows.map((r) => r.key as string);

  it("every foreign key in public and private has an index on its columns", async () => {
    expect(await unindexedKeys()).toEqual([]);
  });

  it("the check catches a new foreign key without an index (control)", async () => {
    await db.admin.query("begin");
    try {
      await db.admin.query("create table public.control_parent (id int primary key)");
      await db.admin.query("create table public.control_child (id int primary key, parent int references public.control_parent (id))");
      expect(await unindexedKeys()).toContain("control_child (parent)");
    } finally {
      await db.admin.query("rollback");
    }
  });
});

-- Indexes for the six composite foreign keys that had none (polish iteration 10; the
-- Supabase performance advisor's "unindexed foreign keys" lint, info level).
--
-- Each key is (parent id, user_id) and cascades or sets null on delete. Without an index,
-- deleting a parent row (a mail connection, a web feed, a report, a newsletter) scans the
-- whole child table to find its rows. tests/db/fk-indexes.test.ts checks that every
-- foreign key in public and private has an index on its columns.
--
-- Additive only: no table, column, policy or data changes, and nothing is dropped
-- (report_feeds_feed_idx stays, although the new (feed_id, user_id) index covers its
-- lookups). The tables are small, so a plain CREATE INDEX inside the migration's
-- transaction is fine; on a large table this would want CREATE INDEX CONCURRENTLY.

create index if not exists newsletters_connection_user_idx on public.newsletters (connection_id, user_id);
create index if not exists newsletters_feed_user_idx on public.newsletters (feed_id, user_id);
create index if not exists summaries_newsletter_user_idx on public.summaries (newsletter_id, user_id);
create index if not exists report_feeds_report_user_idx on public.report_feeds (report_id, user_id);
create index if not exists report_feeds_feed_user_idx on public.report_feeds (feed_id, user_id);
create index if not exists summary_usage_newsletter_user_idx on public.summary_usage (newsletter_id, user_id);

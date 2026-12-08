-- Mail senders count toward the free limit (run 58). Thalia, 2026-12-07: free is one
-- report with up to 3 sources. Mail senders (newsletter_sources, found in the optional Gmail
-- connection) are sources too, so on free, switched-on web newsletters plus switched-on
-- mail senders are at most 3. Paid has no limit.
--
--   * private.sources_on: how many sources a user has switched on (both kinds).
--   * private.feeds_check_limit (the picker's check) and public.reports_set_feeds (the
--     /reports screen) now count both kinds; otherwise as before.
--   * A trigger on newsletter_sources, under the same per-user lock:
--       - a new sender over the limit is added switched off (the pull discovers senders and
--         adds them on by default; at the limit it must not fail, and the user can switch
--         one on later after switching another off);
--       - switching a sender on over the limit is refused with IMP01, as for newsletters.
--     Other changes to a sender (its name, switching it off) are not checked.
--
-- Known: an issue from a newly discovered sender is still summarized in the pull that
-- discovers it (lib/mail/newsletters.ts keeps new senders); from the next pull on, a sender
-- added switched off is dropped. Tested in tests/db/mail-senders-limit.test.ts.

create or replace function private.sources_on(p_user_id uuid) returns integer
language sql stable
set search_path = ''
as $$
  select ((select count(*) from public.web_feeds f where f.user_id = p_user_id and f.included)
        + (select count(*) from public.newsletter_sources s where s.user_id = p_user_id and s.included))::integer;
$$;
revoke all on function private.sources_on(uuid) from public, anon, authenticated, service_role;

-- As in 20261207130000_account_tiers.sql, counting mail senders too.
create or replace function private.feeds_check_limit(p_user_id uuid, p_feed_url text, p_feed_id uuid) returns void
language plpgsql
set search_path = ''
as $$
declare
  v_limit integer;
  v_on integer;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('impartly_feeds:' || p_user_id::text, 0));
  v_limit := private.feed_limit(p_user_id);
  if v_limit is null then
    return;
  end if;
  select count(*) into v_on
  from public.web_feeds f
  where f.user_id = p_user_id
    and f.included
    and f.feed_url is distinct from p_feed_url
    and f.id is distinct from p_feed_id;
  v_on := v_on + (select count(*) from public.newsletter_sources s where s.user_id = p_user_id and s.included);
  if v_on >= v_limit then
    raise exception 'the free plan includes up to % newsletters', v_limit using errcode = 'IMP01';
  end if;
end;
$$;
revoke all on function private.feeds_check_limit(uuid, text, uuid) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------------------
create or replace function private.newsletter_sources_limit() returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_limit integer;
begin
  if not new.included or (tg_op = 'UPDATE' and old.included) then
    return new;
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('impartly_feeds:' || new.user_id::text, 0));
  v_limit := private.feed_limit(new.user_id);
  if v_limit is null then
    return new;
  end if;
  -- The row itself is not counted yet (before insert, or still off before this update).
  if private.sources_on(new.user_id) >= v_limit then
    if tg_op = 'INSERT' then
      new.included := false;
    else
      raise exception 'the free plan includes up to % newsletters', v_limit using errcode = 'IMP01';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function private.newsletter_sources_limit() from public, anon, authenticated, service_role;

create trigger newsletter_sources_limit
  before insert or update of included on public.newsletter_sources
  for each row execute function private.newsletter_sources_limit();

-- ---------------------------------------------------------------------------------------
-- As in 20261207160000_reports_manage.sql, with the limit counting mail senders too.
create or replace function public.reports_set_feeds(
  p_user_id uuid,
  p_report_id uuid,
  p_feed_ids uuid[]
) returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_now timestamptz := private.settings_clock();
  v_old timestamptz;
  v_ids uuid[] := coalesce(p_feed_ids, '{}');
  v_limit integer;
  v_on integer;
begin
  -- The picker's lock first, then the reports lock, in the order the picker takes them
  -- (feeds_check_limit, then ensure_report in the trigger), so the two cannot deadlock and
  -- cannot pass the free limit together.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('impartly_feeds:' || p_user_id::text, 0));
  perform private.reports_lock(p_user_id);
  if not exists (select 1 from public.reports r where r.id = p_report_id and r.user_id = p_user_id) then
    raise exception 'unknown report' using errcode = '22023';
  end if;
  if exists (
    select 1 from pg_catalog.unnest(v_ids) i(id)
    where not exists (select 1 from public.web_feeds f where f.id = i.id and f.user_id = p_user_id)
  ) then
    raise exception 'unknown newsletter' using errcode = '22023';
  end if;
  v_old := private.user_due_for(p_user_id, v_now, 0);

  -- Out: the report's newsletters that are not listed.
  delete from public.report_feeds rf
  where rf.report_id = p_report_id and rf.feed_id <> all (v_ids);
  -- In: the listed ones.
  insert into public.report_feeds (report_id, feed_id, user_id)
  select p_report_id, i.id, p_user_id from pg_catalog.unnest(v_ids) i(id)
  on conflict do nothing;
  -- A newsletter in no report is off; one in a report is on.
  update public.web_feeds f
  set included = exists (select 1 from public.report_feeds rf where rf.feed_id = f.id)
  where f.user_id = p_user_id
    and f.included is distinct from exists (select 1 from public.report_feeds rf where rf.feed_id = f.id);

  -- The free limit, on the result: web newsletters and mail senders (run 58).
  v_limit := private.feed_limit(p_user_id);
  if v_limit is not null then
    v_on := private.sources_on(p_user_id);
    if v_on > v_limit then
      raise exception 'the free plan includes up to % newsletters', v_limit using errcode = 'IMP01';
    end if;
  end if;

  perform private.pull_schedule_reports_changed(p_user_id, v_old, private.user_due_for(p_user_id, v_now, 0));
end;
$$;
revoke all on function public.reports_set_feeds(uuid, uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.reports_set_feeds(uuid, uuid, uuid[]) to service_role;

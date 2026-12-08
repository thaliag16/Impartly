-- Managing reports (run 57). Thalia, 2026-12-07: on paid, any number of reports, each with
-- its own newsletters and its own delivery time; free is one report with up to 3
-- newsletters. The /reports screen calls these server-only functions with the signed-in
-- user's id (as the picker does); users still only read their own rows.
--
--   * public.reports_update: rename a report and set its delivery time and timezone.
--     Changing the first report also writes user_settings, so the settings screen and the
--     first report never disagree. False when the report is not the user's.
--   * public.reports_set_feeds: which of the user's newsletters a report holds. Listed
--     newsletters go in (a switched-off one is switched on, under the free limit: IMP01, as
--     in the picker); the others come out. A newsletter left in no report is switched off,
--     so "on" in the picker always means "in a report". Ids that are not the user's
--     newsletters are refused (22023) and nothing changes; so is a report that is not
--     theirs.
--   * public.reports_delete: delete a report other than the first. Its newsletters that
--     are in no other report move to the first report, so nothing switched on is lost.
--     False for the first report or one that is not the user's.
--
-- Every change resets the scheduled pull the way a new time on the settings screen does
-- (20261124120000_delivery_settings.sql): if the user's last pull was up to date before
-- the change, a delivery that passed before the change is counted as done, so moving or
-- filling a report never causes a late pull for a time already gone; a delivery still
-- ahead today is kept. This closes the gap noted in 20261207150000_report_schedule.sql.
-- Tested in tests/db/reports-manage.test.ts.

-- The reset, given the user's latest delivery (lead 0) before and after a change.
create or replace function private.pull_schedule_reports_changed(
  p_user_id uuid,
  p_old_latest timestamptz,
  p_new_latest timestamptz
) returns void
language sql
set search_path = ''
as $$
  update private.pull_schedule s
  set completed_for = case
        when s.completed_for is not null and (p_old_latest is null or s.completed_for >= p_old_latest)
          then greatest(s.completed_for, p_new_latest)
        else s.completed_for end,
      next_retry_at = case when s.failure_count = 0 then null else s.next_retry_at end
  where s.user_id = p_user_id
    and p_old_latest is distinct from p_new_latest;
$$;
revoke all on function private.pull_schedule_reports_changed(uuid, timestamptz, timestamptz)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------------------
create or replace function public.reports_update(
  p_user_id uuid,
  p_report_id uuid,
  p_name text,
  p_delivery_time time,
  p_timezone text
) returns boolean
language plpgsql security definer
set search_path = ''
as $$
declare
  v_now timestamptz := private.settings_clock();
  v_old timestamptz;
begin
  perform private.reports_lock(p_user_id);
  v_old := private.user_due_for(p_user_id, v_now, 0);
  update public.reports r
  set name = pg_catalog.btrim(p_name), delivery_time = p_delivery_time, timezone = p_timezone
  where r.id = p_report_id and r.user_id = p_user_id;
  if not found then
    return false;
  end if;
  if p_report_id = private.first_report(p_user_id) then
    insert into public.user_settings (user_id, delivery_time, timezone)
    values (p_user_id, p_delivery_time, p_timezone)
    on conflict (user_id) do update
      set delivery_time = excluded.delivery_time, timezone = excluded.timezone, updated_at = now()
      where public.user_settings.delivery_time is distinct from excluded.delivery_time
         or public.user_settings.timezone is distinct from excluded.timezone;
  end if;
  perform private.pull_schedule_reports_changed(p_user_id, v_old, private.user_due_for(p_user_id, v_now, 0));
  return true;
end;
$$;
revoke all on function public.reports_update(uuid, uuid, text, time, text) from public, anon, authenticated;
grant execute on function public.reports_update(uuid, uuid, text, time, text) to service_role;

-- ---------------------------------------------------------------------------------------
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

  -- The free limit, on the result.
  v_limit := private.feed_limit(p_user_id);
  if v_limit is not null then
    select count(*) into v_on from public.web_feeds f where f.user_id = p_user_id and f.included;
    if v_on > v_limit then
      raise exception 'the free plan includes up to % newsletters', v_limit using errcode = 'IMP01';
    end if;
  end if;

  perform private.pull_schedule_reports_changed(p_user_id, v_old, private.user_due_for(p_user_id, v_now, 0));
end;
$$;
revoke all on function public.reports_set_feeds(uuid, uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.reports_set_feeds(uuid, uuid, uuid[]) to service_role;

-- ---------------------------------------------------------------------------------------
create or replace function public.reports_delete(
  p_user_id uuid,
  p_report_id uuid
) returns boolean
language plpgsql security definer
set search_path = ''
as $$
declare
  v_now timestamptz := private.settings_clock();
  v_old timestamptz;
  v_first uuid;
begin
  perform private.reports_lock(p_user_id);
  v_first := private.first_report(p_user_id);
  if v_first is null or p_report_id = v_first
     or not exists (select 1 from public.reports r where r.id = p_report_id and r.user_id = p_user_id) then
    return false;
  end if;
  v_old := private.user_due_for(p_user_id, v_now, 0);
  insert into public.report_feeds (report_id, feed_id, user_id)
  select v_first, rf.feed_id, p_user_id
  from public.report_feeds rf
  where rf.report_id = p_report_id
    and not exists (
      select 1 from public.report_feeds other
      where other.feed_id = rf.feed_id and other.report_id <> p_report_id
    )
  on conflict do nothing;
  delete from public.reports r where r.id = p_report_id and r.user_id = p_user_id;
  perform private.pull_schedule_reports_changed(p_user_id, v_old, private.user_due_for(p_user_id, v_now, 0));
  return true;
end;
$$;
revoke all on function public.reports_delete(uuid, uuid) from public, anon, authenticated;
grant execute on function public.reports_delete(uuid, uuid) to service_role;

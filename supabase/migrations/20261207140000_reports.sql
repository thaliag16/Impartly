-- Reports (run 54). Thalia, 2026-12-07: free is one report with up to 3 newsletters; one
-- paid tier with any number of reports, each with its own newsletters and its own delivery
-- time (voice and speed stay one setting per person).
--
--   * public.reports: a user's reports, each with a name, a delivery time and a timezone.
--     public.report_feeds: which of the user's newsletters (web_feeds) each report holds; a
--     newsletter may be in more than one report. Users read their own rows; only the server
--     writes them (through the functions below and the triggers).
--   * Until the app manages reports itself (runs 55 to 57), the database keeps the user's
--     first report (the oldest) in step with today's screens:
--       - a newsletter switched on (picked, or switched back on) goes into the first report
--         unless it is already in a report; the first report is made when needed, at the
--         delivery time in user_settings (07:00 UTC without a row, as the schedule assumes);
--       - a newsletter switched off leaves every report; one removed leaves with it;
--       - changing the delivery time or timezone on the settings screen moves the first
--         report.
--   * public.reports_create (server only): a new report. Free accounts get one report
--     (refused with SQLSTATE IMP01, as the newsletter limit); paid any number.
--   * private.reports_backfill: one report for every existing user, holding the
--     newsletters they have on, at their delivery time. Run once below; safe to rerun.
--
-- The scheduled pull and the briefing still work per user until runs 55 and 56. Tested in
-- tests/db/reports.test.ts and tests/db/rls.test.ts.

create table public.reports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null default 'My briefing' check (char_length(btrim(name)) between 1 and 60 and char_length(name) <= 60),
  delivery_time time not null default '07:00',
  timezone text not null default 'UTC' check (private.is_valid_timezone(timezone)),
  -- clock_timestamp, not now(): reports made in one transaction still have an order.
  created_at timestamptz not null default clock_timestamp(),
  unique (id, user_id)
);
create index reports_user_idx on public.reports (user_id, created_at, id);

create table public.report_feeds (
  report_id uuid not null,
  feed_id uuid not null,
  user_id uuid not null,
  primary key (report_id, feed_id),
  -- Both belong to the same user: a report cannot hold someone else's newsletter.
  foreign key (report_id, user_id) references public.reports (id, user_id) on delete cascade,
  foreign key (feed_id, user_id) references public.web_feeds (id, user_id) on delete cascade
);
create index report_feeds_feed_idx on public.report_feeds (feed_id);

alter table public.reports enable row level security;
alter table public.report_feeds enable row level security;
revoke all on table public.reports from anon, authenticated;
revoke all on table public.report_feeds from anon, authenticated;
grant select on table public.reports to authenticated;
grant select on table public.report_feeds to authenticated;

create policy "reports: read own" on public.reports
  for select to authenticated using (user_id = (select auth.uid()));
create policy "report_feeds: read own" on public.report_feeds
  for select to authenticated using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------------------
-- The per-user lock every report change takes, so two changes at once cannot make two
-- first reports or pass the free limit.
create or replace function private.reports_lock(p_user_id uuid) returns void
language sql
set search_path = ''
as $$
  select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('impartly_reports:' || p_user_id::text, 0));
$$;
revoke all on function private.reports_lock(uuid) from public, anon, authenticated, service_role;

create or replace function private.first_report(p_user_id uuid) returns uuid
language sql stable
set search_path = ''
as $$
  select r.id from public.reports r where r.user_id = p_user_id order by r.created_at, r.id limit 1;
$$;
revoke all on function private.first_report(uuid) from public, anon, authenticated, service_role;

-- The user's first report, made (at their delivery time) if they have none.
create or replace function private.ensure_report(p_user_id uuid) returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_id uuid;
begin
  perform private.reports_lock(p_user_id);
  v_id := private.first_report(p_user_id);
  if v_id is null then
    insert into public.reports (user_id, delivery_time, timezone)
    select p_user_id, coalesce(s.delivery_time, time '07:00'), coalesce(s.timezone, 'UTC')
    from (select 1) one
    left join public.user_settings s on s.user_id = p_user_id
    returning id into v_id;
  end if;
  return v_id;
end;
$$;
revoke all on function private.ensure_report(uuid) from public, anon, authenticated, service_role;

-- Most reports a user may have: 1 on free, none (null) on paid.
create or replace function private.report_limit(p_user_id uuid) returns integer
language sql stable
set search_path = ''
as $$
  select case coalesce((select t.tier from public.account_tiers t where t.user_id = p_user_id), 'free')
    when 'paid' then null
    else 1
  end;
$$;
revoke all on function private.report_limit(uuid) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------------------
-- A new, empty report. Server only; the paid screens for it come in run 57.
create or replace function public.reports_create(
  p_user_id uuid,
  p_name text,
  p_delivery_time time,
  p_timezone text
) returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  v_limit integer;
  v_id uuid;
begin
  perform private.reports_lock(p_user_id);
  v_limit := private.report_limit(p_user_id);
  if v_limit is not null
     and (select count(*) from public.reports r where r.user_id = p_user_id) >= v_limit then
    raise exception 'the free plan includes one report' using errcode = 'IMP01';
  end if;
  insert into public.reports (user_id, name, delivery_time, timezone)
  values (p_user_id, p_name, p_delivery_time, p_timezone)
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.reports_create(uuid, text, time, text) from public, anon, authenticated;
grant execute on function public.reports_create(uuid, text, time, text) to service_role;

-- ---------------------------------------------------------------------------------------
-- Keeping the first report in step with the picker (rules in the header).
create or replace function private.web_feeds_report_sync() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if new.included then
    if not exists (select 1 from public.report_feeds rf where rf.feed_id = new.id) then
      insert into public.report_feeds (report_id, feed_id, user_id)
      values (private.ensure_report(new.user_id), new.id, new.user_id)
      on conflict do nothing;
    end if;
  else
    delete from public.report_feeds rf where rf.feed_id = new.id;
  end if;
  return null;
end;
$$;
revoke all on function private.web_feeds_report_sync() from public, anon, authenticated, service_role;

create trigger web_feeds_report_sync
  after insert or update of included on public.web_feeds
  for each row execute function private.web_feeds_report_sync();

-- ... and with the settings screen's delivery time and timezone.
create or replace function private.user_settings_report_sync() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  update public.reports r
  set delivery_time = new.delivery_time, timezone = new.timezone
  where r.id = private.first_report(new.user_id)
    and (r.delivery_time is distinct from new.delivery_time or r.timezone is distinct from new.timezone);
  return null;
end;
$$;
revoke all on function private.user_settings_report_sync() from public, anon, authenticated, service_role;

create trigger user_settings_report_sync
  after insert or update of delivery_time, timezone on public.user_settings
  for each row execute function private.user_settings_report_sync();

-- ---------------------------------------------------------------------------------------
-- Every existing user with newsletters or settings gets a first report; every newsletter
-- they have on that is in no report goes into it. Safe to run again.
create or replace function private.reports_backfill() returns void
language plpgsql
set search_path = ''
as $$
declare
  v_user uuid;
  v_report uuid;
begin
  for v_user in
    select f.user_id from public.web_feeds f
    union
    select s.user_id from public.user_settings s
  loop
    v_report := private.ensure_report(v_user);
    insert into public.report_feeds (report_id, feed_id, user_id)
    select v_report, f.id, f.user_id
    from public.web_feeds f
    where f.user_id = v_user
      and f.included
      and not exists (select 1 from public.report_feeds rf where rf.feed_id = f.id)
    on conflict do nothing;
  end loop;
end;
$$;
revoke all on function private.reports_backfill() from public, anon, authenticated, service_role;

select private.reports_backfill();

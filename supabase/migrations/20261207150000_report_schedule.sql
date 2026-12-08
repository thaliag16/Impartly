-- The scheduled pull follows reports (run 55). Thalia, 2026-12-07: on paid, each report
-- has its own delivery time.
--
-- Before this, a user was due at the one delivery time in user_settings. Now a user is due
-- at the latest delivery of any of their reports that counts:
--   * a report that holds at least one newsletter, and
--   * always their first report (the oldest), which also stands for their mailbox until
--     mail senders join reports (run 58);
-- so a morning and an evening report each get a pull before their own time (the lead time
-- as before). completed_for still records the last delivery pulled for, so missed
-- deliveries still do not pile up. One pull still fetches every newsletter the user has on
-- (every one is in a report since run 54), so a pull for the evening report also brings
-- the morning report's newsletters up to date; each new issue is still summarized once.
-- A user with no report yet (a mailbox only) keeps the old rule: user_settings, else 07:00
-- UTC.
--
-- pull_claim_next and pull_any_due are replaced with the same conditions as before except
-- the delivery. Changing a report's own time (not through the settings screen) has no
-- screen until run 57, which will reset the schedule as user_settings changes do now.
-- Tested in tests/db/report-schedule.test.ts and tests/db/scheduled-pull.test.ts.

-- The delivery a user's pull is for at p_now: the latest one, over the reports that count,
-- whose lead time has started. Null when none has (cannot happen: every report has a
-- delivery every day).
create or replace function private.user_due_for(p_user_id uuid, p_now timestamptz, p_lead_minutes integer)
returns timestamptz
language sql stable
set search_path = ''
as $$
  select case
    when exists (select 1 from public.reports r where r.user_id = p_user_id) then (
      select max(private.delivery_due_at(p_now, r.delivery_time, r.timezone, pg_catalog.make_interval(mins => p_lead_minutes)))
      from public.reports r
      where r.user_id = p_user_id
        and (r.id = private.first_report(p_user_id)
             or exists (select 1 from public.report_feeds rf where rf.report_id = r.id))
    )
    else (
      select private.delivery_due_at(
        p_now,
        coalesce(us.delivery_time, time '07:00'),
        coalesce(us.timezone, 'UTC'),
        pg_catalog.make_interval(mins => p_lead_minutes))
      from (select 1) one
      left join public.user_settings us on us.user_id = p_user_id
    )
  end;
$$;
revoke all on function private.user_due_for(uuid, timestamptz, integer) from public, anon, authenticated, service_role;

-- As in 20261123180000_scheduled_pull.sql, with the delivery from private.user_due_for.
create or replace function public.pull_claim_next(
  p_now timestamptz,
  p_lead_minutes integer,
  p_lease_seconds integer,
  p_owner uuid
) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_user uuid;
  v_due timestamptz;
  v_started timestamptz;
begin
  if p_now is null or p_owner is null then
    raise exception 'p_now and p_owner are required' using errcode = '22004';
  end if;
  if p_lead_minutes is null or p_lead_minutes not between 0 and 360 then
    raise exception 'lead must be 0 to 360 minutes' using errcode = '22023';
  end if;
  if p_lease_seconds is null or p_lease_seconds not between 30 and 3600 then
    raise exception 'lease must be 30 to 3600 seconds' using errcode = '22023';
  end if;

  select s.user_id, d.due_for into v_user, v_due
  from private.pull_schedule s
  cross join lateral (select private.user_due_for(s.user_id, p_now, p_lead_minutes) as due_for) d
  where (exists (select 1 from public.web_feeds f where f.user_id = s.user_id and f.included)
         or exists (select 1 from public.mail_connections c where c.user_id = s.user_id and c.status = 'active'))
    and d.due_for is not null
    and (s.completed_for is null or d.due_for > s.completed_for)
    and (s.lease_expires_at is null or s.lease_expires_at <= p_now)
    and (s.next_retry_at is null or s.next_retry_at <= p_now)
  order by d.due_for, s.user_id
  limit 1
  for update of s skip locked;

  if v_user is null then
    return null;
  end if;

  update private.pull_schedule s
  set cycle_started_at = case when s.cycle_due_for is distinct from v_due then p_now else s.cycle_started_at end,
      cycle_due_for = v_due,
      lease_owner = p_owner,
      lease_expires_at = p_now + pg_catalog.make_interval(secs => p_lease_seconds)
  where s.user_id = v_user
  returning s.cycle_started_at into v_started;

  return jsonb_build_object('user_id', v_user, 'due_for', v_due, 'cycle_started_at', v_started);
end;
$$;

revoke all on function public.pull_claim_next(timestamptz, integer, integer, uuid) from public, anon, authenticated;
grant execute on function public.pull_claim_next(timestamptz, integer, integer, uuid) to service_role;

-- As in 20261205120000_cron_skip_idle.sql, with the same delivery as pull_claim_next.
create or replace function private.pull_any_due(p_now timestamptz, p_lead_minutes integer) returns boolean
language sql stable
set search_path = ''
as $$
  select exists (
    select 1
    from private.pull_schedule s
    cross join lateral (select private.user_due_for(s.user_id, p_now, p_lead_minutes) as due_for) d
    where (exists (select 1 from public.web_feeds f where f.user_id = s.user_id and f.included)
           or exists (select 1 from public.mail_connections c where c.user_id = s.user_id and c.status = 'active'))
      and d.due_for is not null
      and (s.completed_for is null or d.due_for > s.completed_for)
      and (s.lease_expires_at is null or s.lease_expires_at <= p_now)
      and (s.next_retry_at is null or s.next_retry_at <= p_now)
  );
$$;

revoke all on function private.pull_any_due(timestamptz, integer) from public, anon, authenticated, service_role;

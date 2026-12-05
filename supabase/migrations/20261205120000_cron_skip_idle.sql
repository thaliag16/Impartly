-- The cron tick calls the pull route only when someone is due (run 34).
--
-- Before this, private.cron_pull_tick() POSTed to /api/cron/pull every 5 minutes (288
-- calls a day) and the route almost always found nobody to pull. Now the tick asks the
-- database first, with the same rule pull_claim_next uses, and skips the call when the
-- answer is no. The route still claims users itself, so a tick that does call behaves as
-- before.
--
-- The lead time: the route reads PULL_LEAD_MINUTES (default 30). The tick reads the
-- optional Vault secret impartly_pull_lead_minutes (0 to 360, default 30). Set both to the
-- same value if you change it. If only the route's is raised, pulls still happen, just
-- later (at the tick's 30 minutes before delivery).

-- True when at least one user would be claimed by pull_claim_next(p_now, p_lead_minutes, ...):
-- the same conditions, without the lease or row locks.
create or replace function private.pull_any_due(p_now timestamptz, p_lead_minutes integer) returns boolean
language sql stable
set search_path = ''
as $$
  select exists (
    select 1
    from private.pull_schedule s
    left join public.user_settings us on us.user_id = s.user_id
    cross join lateral (
      select private.delivery_due_at(
        p_now,
        coalesce(us.delivery_time, time '07:00'),
        coalesce(us.timezone, 'UTC'),
        pg_catalog.make_interval(mins => p_lead_minutes)
      ) as due_for
    ) d
    where (exists (select 1 from public.web_feeds f where f.user_id = s.user_id and f.included)
           or exists (select 1 from public.mail_connections c where c.user_id = s.user_id and c.status = 'active'))
      and d.due_for is not null
      and (s.completed_for is null or d.due_for > s.completed_for)
      and (s.lease_expires_at is null or s.lease_expires_at <= p_now)
      and (s.next_retry_at is null or s.next_retry_at <= p_now)
  );
$$;

revoke all on function private.pull_any_due(timestamptz, integer) from public, anon, authenticated, service_role;

-- The tick's lead time: Vault's impartly_pull_lead_minutes when it is a whole number from
-- 0 to 360, else 30 (the route's default).
create or replace function private.cron_pull_lead_minutes() returns integer
language plpgsql stable
set search_path = ''
as $$
declare
  v_raw text;
begin
  select ds.decrypted_secret into v_raw from vault.decrypted_secrets ds where ds.name = 'impartly_pull_lead_minutes';
  if v_raw is not null and v_raw ~ '^[0-9]{1,3}$' and v_raw::integer between 0 and 360 then
    return v_raw::integer;
  end if;
  return 30;
end;
$$;

revoke all on function private.cron_pull_lead_minutes() from public, anon, authenticated, service_role;

-- As in 20261123180000_scheduled_pull.sql, plus the due check before the call.
create or replace function private.cron_pull_tick() returns bigint
language plpgsql
set search_path = ''
as $$
declare
  v_url text;
  v_secret text;
begin
  select ds.decrypted_secret into v_url from vault.decrypted_secrets ds where ds.name = 'impartly_pull_url';
  select ds.decrypted_secret into v_secret from vault.decrypted_secrets ds where ds.name = 'impartly_cron_secret';
  if v_url is null or v_secret is null or length(v_secret) < 32 then
    raise notice 'impartly scheduled pull: set the impartly_pull_url and impartly_cron_secret Vault secrets (see README)';
    return null;
  end if;
  if v_url !~ '^https://[^/?#@[:space:]]+/' then
    raise notice 'impartly scheduled pull: impartly_pull_url must be an https URL';
    return null;
  end if;
  if not private.pull_any_due(pg_catalog.now(), private.cron_pull_lead_minutes()) then
    return null; -- nobody to pull: no call to the route
  end if;
  return net.http_post(
    url := v_url,
    body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_secret),
    timeout_milliseconds := 65000
  );
end;
$$;

revoke all on function private.cron_pull_tick() from public, anon, authenticated, service_role;

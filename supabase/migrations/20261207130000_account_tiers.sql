-- Tiers (run 53). Thalia, 2026-12-07: "for the free tier lets have the user be able to run
-- one audio report with 2-3 sources. for other tiers lets have them run different reports
-- with any different sources". Her choices: the tier is set by hand (no payments yet);
-- free is one report with up to 3 newsletters; one paid tier with no limits.
--
--   * public.account_tiers: one row per user who is not on the default. No row means free.
--     Users read their own row; nobody writes it through the API. Thalia sets it in the
--     Supabase table editor or SQL editor:
--       insert into public.account_tiers (user_id, tier) values ('<user id>', 'paid')
--       on conflict (user_id) do update set tier = excluded.tier, updated_at = now();
--   * The free limit (3 switched-on newsletters) is checked inside the server-only
--     feeds_subscribe and feeds_set_included, under a per-user lock, so adds at the same
--     moment cannot pass it. A refusal raises SQLSTATE IMP01, which the picker turns into
--     "The free plan includes up to 3 newsletters".
--   * Newsletters already on are left as they are; the limit applies when one is added or
--     switched on. (Reports, and one report on free, come in run 54.)

create table public.account_tiers (
  user_id uuid primary key references auth.users (id) on delete cascade,
  tier text not null default 'free' check (tier in ('free', 'paid')),
  updated_at timestamptz not null default now()
);

alter table public.account_tiers enable row level security;
revoke all on table public.account_tiers from anon, authenticated;
grant select on table public.account_tiers to authenticated;

create policy "account_tiers: read own" on public.account_tiers
  for select to authenticated using (user_id = (select auth.uid()));

-- Most newsletters a user may have switched on: 3 on free, none (null) on paid.
create or replace function private.feed_limit(p_user_id uuid) returns integer
language sql stable
set search_path = ''
as $$
  select case coalesce((select t.tier from public.account_tiers t where t.user_id = p_user_id), 'free')
    when 'paid' then null
    else 3
  end;
$$;

revoke all on function private.feed_limit(uuid) from public, anon, authenticated, service_role;

-- Refuses (IMP01) when switching on one more feed would pass the user's limit. p_feed_url
-- or p_feed_id names the feed being switched on, which does not count against itself.
-- Takes the per-user lock first, so the count is not raced by another add.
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
  if v_on >= v_limit then
    raise exception 'the free plan includes up to % newsletters', v_limit using errcode = 'IMP01';
  end if;
end;
$$;

revoke all on function private.feeds_check_limit(uuid, text, uuid) from public, anon, authenticated, service_role;

-- As in 20261123150000_web_feeds.sql, plus the limit check.
create or replace function public.feeds_subscribe(
  p_user_id uuid,
  p_feed_url text,
  p_feed_format text,
  p_title text,
  p_homepage_url text,
  p_catalog_id text
) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_inserted boolean;
begin
  perform private.feeds_check_limit(p_user_id, p_feed_url, null);
  insert into public.web_feeds (user_id, feed_url, feed_format, title, homepage_url, catalog_id)
  values (p_user_id, p_feed_url, p_feed_format, left(p_title, 200), p_homepage_url, p_catalog_id)
  on conflict (user_id, feed_url) do update set included = true
  returning id, (xmax = 0) into v_id, v_inserted;
  return jsonb_build_object('id', v_id, 'inserted', v_inserted);
end;
$$;

-- As in 20261123160000_feed_picker.sql, plus the limit check when switching on.
create or replace function public.feeds_set_included(
  p_user_id uuid,
  p_feed_id uuid,
  p_included boolean
) returns boolean
language plpgsql security definer
set search_path = ''
as $$
begin
  if p_included is null then
    raise exception 'included must be true or false' using errcode = '22023';
  end if;
  if p_included then
    perform private.feeds_check_limit(p_user_id, null, p_feed_id);
  end if;
  update public.web_feeds f set included = p_included
  where f.id = p_feed_id and f.user_id = p_user_id;
  return found;
end;
$$;

-- Server only, as before.
revoke all on function public.feeds_subscribe(uuid, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.feeds_subscribe(uuid, text, text, text, text, text) to service_role;
revoke all on function public.feeds_set_included(uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.feeds_set_included(uuid, uuid, boolean) to service_role;

-- Daily caps on paid calls (Thalia, 2026-12-25: nobody should be able to run up the bill).
--
-- Before this, spoken answers were capped per person per day (answer_take, two arguments)
-- and summaries only per run, and nothing was capped across the whole app, so many
-- accounts together had no limit. This adds an app-wide daily cap for each, and a daily
-- cap on summaries per person.
--
-- public.answer_take(user, cap, total cap) and public.summary_take(user, cap, total cap)
-- count one call and say whether it may go ahead. Both are called by the server just
-- before the model is asked. The caps are the server's settings (lib/spend-caps.ts). A
-- refusal counts against nobody. Days are UTC.
--
-- Additive: nothing is dropped or changed. The two-argument answer_take stays, so the app
-- version running while this is applied keeps working.
-- Privacy: counts per day. No text of any kind.

-- Calls across the whole app. No user id, so deleting an account gives nothing back.
create table private.paid_call_totals (
  day date not null,
  kind text not null check (kind in ('answer', 'summary')),
  calls integer not null check (calls >= 0),
  primary key (day, kind)
);

alter table private.paid_call_totals enable row level security;
revoke all on table private.paid_call_totals from public, anon, authenticated, service_role;

-- Summaries started per person per day (answers have public.answer_usage).
create table private.summary_user_days (
  user_id uuid not null references auth.users (id) on delete cascade,
  day date not null,
  summaries integer not null check (summaries >= 0),
  primary key (user_id, day)
);

alter table private.summary_user_days enable row level security;
revoke all on table private.summary_user_days from public, anon, authenticated, service_role;

-- Locks today's app-wide row for this kind (so calls at the same moment count one after
-- the other) and returns its count.
create function private.paid_calls_today(p_kind text, p_day date) returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_calls integer;
begin
  insert into private.paid_call_totals (day, kind, calls) values (p_day, p_kind, 0)
  on conflict (day, kind) do nothing;
  select t.calls into v_calls from private.paid_call_totals t
  where t.day = p_day and t.kind = p_kind for update;
  return v_calls;
end;
$$;

revoke all on function private.paid_calls_today(text, date) from public, anon, authenticated, service_role;

create function public.answer_take(p_user_id uuid, p_cap integer, p_total_cap integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_day date := (now() at time zone 'utc')::date;
  v_used integer;
  v_result jsonb;
begin
  if p_user_id is null or p_cap is null or p_cap < 0 or p_total_cap is null or p_total_cap < 0 then
    raise exception 'answer_take: a user and caps of 0 or more are required' using errcode = '22023';
  end if;
  if private.paid_calls_today('answer', v_day) >= p_total_cap then
    select u.answers into v_used from public.answer_usage u where u.user_id = p_user_id and u.day = v_day;
    return jsonb_build_object('allowed', false, 'used', coalesce(v_used, 0));
  end if;
  v_result := public.answer_take(p_user_id, p_cap);
  if (v_result ->> 'allowed')::boolean then
    update private.paid_call_totals t set calls = t.calls + 1 where t.day = v_day and t.kind = 'answer';
  end if;
  return v_result;
end;
$$;

create function public.summary_take(p_user_id uuid, p_cap integer, p_total_cap integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_day date := (now() at time zone 'utc')::date;
  v_total integer;
  v_used integer;
begin
  if p_user_id is null or p_cap is null or p_cap < 0 or p_total_cap is null or p_total_cap < 0 then
    raise exception 'summary_take: a user and caps of 0 or more are required' using errcode = '22023';
  end if;
  -- The app-wide row is locked from here on, so the person's count cannot be raced either.
  v_total := private.paid_calls_today('summary', v_day);
  select d.summaries into v_used from private.summary_user_days d where d.user_id = p_user_id and d.day = v_day;
  v_used := coalesce(v_used, 0);
  if v_total >= p_total_cap or v_used >= p_cap then
    return jsonb_build_object('allowed', false, 'used', v_used);
  end if;
  insert into private.summary_user_days as d (user_id, day, summaries) values (p_user_id, v_day, 1)
  on conflict (user_id, day) do update set summaries = d.summaries + 1;
  update private.paid_call_totals t set calls = t.calls + 1 where t.day = v_day and t.kind = 'summary';
  return jsonb_build_object('allowed', true, 'used', v_used + 1);
end;
$$;

revoke all on function public.answer_take(uuid, integer, integer) from public, anon, authenticated;
revoke all on function public.summary_take(uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.answer_take(uuid, integer, integer) to service_role;
grant execute on function public.summary_take(uuid, integer, integer) to service_role;

-- Phase 3 (Converse), run 47: a daily cap on spoken answers per user, a cost guard for the
-- paid answer model (PROGRESS.md "Phase 3 plan", item 6). One row per user per UTC day
-- with the number of answers started that day.
--
-- Who writes it: only public.answer_take, called by /api/answer with the service role
-- (lib/routes/deps.ts) before the model is asked. It adds one if the user is under the cap
-- and says whether the answer may go ahead, in one statement, so answers asked at the same
-- moment never pass the cap. The cap itself is the server's MAX_ANSWERS_PER_DAY.
-- Users may read their own counts (to show what is left, later); they cannot write them.
-- Privacy: a count per day. No question text, no answer text.

create table public.answer_usage (
  user_id uuid not null references auth.users (id) on delete cascade,
  day date not null,
  answers integer not null check (answers between 0 and 100000),
  primary key (user_id, day)
);

alter table public.answer_usage enable row level security;
revoke all on table public.answer_usage from anon, authenticated;
grant select on table public.answer_usage to authenticated;

create policy "answer_usage: read own" on public.answer_usage
  for select to authenticated using (user_id = (select auth.uid()));

-- Counts one answer for p_user_id today (UTC) if fewer than p_cap were started today.
-- Returns {"allowed": boolean, "used": today's count after this call}.
create function public.answer_take(p_user_id uuid, p_cap integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_day date := (now() at time zone 'utc')::date;
  v_used integer;
begin
  if p_user_id is null or p_cap is null or p_cap < 0 then
    raise exception 'answer_take: a user and a cap of 0 or more are required' using errcode = '22023';
  end if;
  if p_cap > 0 then
    insert into public.answer_usage as u (user_id, day, answers)
    values (p_user_id, v_day, 1)
    on conflict (user_id, day) do update
      set answers = u.answers + 1
      where u.answers < p_cap
    returning u.answers into v_used;
  end if;
  if v_used is not null then
    return jsonb_build_object('allowed', true, 'used', v_used);
  end if;
  select u.answers into v_used from public.answer_usage u where u.user_id = p_user_id and u.day = v_day;
  return jsonb_build_object('allowed', false, 'used', coalesce(v_used, 0));
end;
$$;

revoke all on function public.answer_take(uuid, integer) from public, anon, authenticated;
grant execute on function public.answer_take(uuid, integer) to service_role;

-- Run 60: mail from a switched-off sender is not summarized.
--
-- The pull stores a mail issue before it adds the sender to newsletter_sources, so on the
-- free plan a sender discovered while 3 sources are on (added switched off, run 58) still
-- had its first issue summarized, and the briefing played it. An issue already stored from
-- a sender the listener switches off was summarized too. Both cost summary money for
-- something that should not play (run 21's decision: a switched-off newsletter drops out at
-- once). The briefing loader skips them as well (lib/briefing/load.ts).
--
-- Only mail issues are filtered here: web issues come from a feed, and a switched-off feed
-- is not pulled. A mail issue whose sender has no row yet is kept (the pull adds the row
-- after storing; new senders are switched on by default when there is room).

create or replace function public.pipeline_pending_summaries(
  p_user_id uuid,
  p_length text,
  p_since timestamptz,
  p_limit integer
) returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(row_to_json(t)::jsonb order by t.received_at desc), '[]'::jsonb)
  from (
    select n.id, n.sender_address, n.sender_name, n.subject, n.received_at, n.body_text
    from public.newsletters n
    where n.user_id = p_user_id
      and n.received_at >= p_since
      and not exists (
        select 1 from public.summaries s where s.newsletter_id = n.id and s.length = p_length
      )
      and not (
        n.connection_id is not null
        and exists (
          select 1 from public.newsletter_sources ns
          where ns.user_id = p_user_id
            and ns.sender_address = lower(n.sender_address)
            and not ns.included
        )
      )
    order by n.received_at desc
    limit greatest(0, least(p_limit, 500))
  ) t
$$;

revoke all on function public.pipeline_pending_summaries(uuid, text, timestamptz, integer) from public, anon, authenticated;
grant execute on function public.pipeline_pending_summaries(uuid, text, timestamptz, integer) to service_role;

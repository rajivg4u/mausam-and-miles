-- V4.4.4.2: atomic weighted admission for nearby batch requests.
-- Apply after migration 19. Shares the existing counter with legacy GET calls.
-- No existing functions, limits, data, table grants or RLS policies change.
begin;
create or replace function public.consume_nearby_batch_rate_limit(p_user_id uuid, p_cost integer)
returns table (allowed boolean, retry_after_seconds integer)
language plpgsql security definer set search_path = ''
as $fn$
declare
  v_now timestamptz := clock_timestamp();
  v_started timestamptz;
begin
  if p_user_id is null or p_cost is null or p_cost < 1 or p_cost > 15 then
    raise exception 'Invalid nearby batch' using errcode = '22023';
  end if;
  insert into public.api_rate_limits as r (user_id, scope, window_started_at, requests)
  values (p_user_id, 'nearby-recommendations', v_now, p_cost)
  on conflict (user_id, scope) do update
    set requests = case when r.window_started_at <= v_now - interval '60 seconds'
                        then p_cost else r.requests + p_cost end,
        window_started_at = case when r.window_started_at <= v_now - interval '60 seconds'
                                 then v_now else r.window_started_at end
    where r.window_started_at <= v_now - interval '60 seconds' or r.requests <= 30 - p_cost
  returning r.window_started_at into v_started;
  if found then
    return query select true, 0;
  else
    select r.window_started_at into v_started from public.api_rate_limits r
     where r.user_id = p_user_id and r.scope = 'nearby-recommendations';
    return query select false, greatest(1, least(60,
      ceil(extract(epoch from (v_started + interval '60 seconds' - clock_timestamp())))::integer));
  end if;
end;
$fn$;
revoke all on function public.consume_nearby_batch_rate_limit(uuid, integer)
 from public, anon, authenticated, service_role;
grant execute on function public.consume_nearby_batch_rate_limit(uuid, integer) to service_role;
commit;

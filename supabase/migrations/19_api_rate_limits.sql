-- V4.3.4.3.2.2.9: shared application API rate limits.
-- Install before deploying the corresponding application patch.
begin;

create table if not exists public.api_rate_limits (
  user_id uuid not null references auth.users(id) on delete cascade,
  scope text not null check (scope in (
    'journey-route', 'journey-weather', 'nearby-recommendations',
    'geocode', 'weather', 'places', 'contribution', 'reverse-geocode'
  )),
  window_started_at timestamptz not null,
  requests integer not null check (requests > 0 and requests <= 60),
  primary key (user_id, scope)
);

-- One row for the application-wide public reverse-geocoder admission gate.
create table if not exists public.api_provider_cooldowns (
  provider text primary key check (provider = 'nominatim'),
  next_allowed_at timestamptz not null
);

alter table public.api_rate_limits enable row level security;
alter table public.api_provider_cooldowns enable row level security;
-- Counters are internal. No direct client or service-role table access is needed.
revoke all on table public.api_rate_limits, public.api_provider_cooldowns
  from public, anon, authenticated, service_role;

create or replace function public.consume_api_rate_limit(p_user_id uuid, p_scope text)
returns table (allowed boolean, retry_after_seconds integer)
language plpgsql security definer set search_path = ''
as $fn$
declare
  v_limit integer;
  v_seconds integer := 60;
  v_window interval;
  v_now timestamptz := clock_timestamp();
  v_started timestamptz;
  v_next timestamptz;
begin
  -- Limits are server-owned constants; callers cannot supply counter limits.
  case p_scope
    when 'journey-route' then v_limit := 10;
    when 'journey-weather' then v_limit := 20;
    when 'nearby-recommendations' then v_limit := 30;
    when 'geocode' then v_limit := 60;
    when 'weather' then v_limit := 30;
    when 'places' then v_limit := 20;
    when 'contribution' then v_limit := 10; v_seconds := 3600;
    when 'reverse-geocode' then v_limit := 10;
    else raise exception 'Invalid rate-limit scope' using errcode = '22023';
  end case;
  if p_user_id is null then
    raise exception 'Missing user' using errcode = '22023';
  end if;
  v_window := make_interval(secs => v_seconds);

  -- A single atomic UPSERT per user/scope; concurrent requests cannot
  -- read the same remaining slot and both increment past the limit.
  -- Windows begin at the first admitted attempt, not at wall-clock boundaries.
  insert into public.api_rate_limits as r (user_id, scope, window_started_at, requests)
  values (p_user_id, p_scope, v_now, 1)
  on conflict (user_id, scope) do update
    set requests = case
        when r.window_started_at <= v_now - v_window then 1
        else r.requests + 1
      end,
      window_started_at = case
        when r.window_started_at <= v_now - v_window then v_now
        else r.window_started_at
      end
    where r.window_started_at <= v_now - v_window or r.requests < v_limit
  returning r.window_started_at into v_started;

  if not found then
    select r.window_started_at into v_started
    from public.api_rate_limits r
    where r.user_id = p_user_id and r.scope = p_scope;
    return query select false,
      greatest(1, least(v_seconds,
        ceil(extract(epoch from (v_started + v_window - clock_timestamp())))::integer));
    return;
  end if;

  -- Nominatim's public service has an application-wide maximum of 1 request/s.
  -- Reserve a slot no more frequently than every two seconds, across users
  -- and server instances. This is an admission guard, not a network dispatcher.
  -- A globally denied attempt still counts against the user's own window.
  if p_scope = 'reverse-geocode' then
    insert into public.api_provider_cooldowns as c (provider, next_allowed_at)
    values ('nominatim', clock_timestamp() + interval '2 seconds')
    on conflict (provider) do update
      set next_allowed_at = clock_timestamp() + interval '2 seconds'
      where c.next_allowed_at <= clock_timestamp()
    returning c.next_allowed_at into v_next;
    if not found then
      return query select false, 2;
      return;
    end if;
  end if;

  return query select true, 0;
end;
$fn$;

revoke all on function public.consume_api_rate_limit(uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.consume_api_rate_limit(uuid, text) to service_role;

commit;

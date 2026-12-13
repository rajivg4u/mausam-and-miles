-- Apply with both cron jobs paused. UTC daily budget; one reservation per request of <=20 results.
begin;
create table if not exists public.geoapify_usage (day date primary key, credits integer not null check (credits between 0 and 2000));
alter table public.geoapify_usage enable row level security;
revoke all on public.geoapify_usage from public, anon, authenticated;
grant select on public.geoapify_usage to service_role;
create or replace function public.reserve_geoapify_credit() returns boolean language plpgsql security definer set search_path='' as $$
begin
 insert into public.geoapify_usage as u(day,credits) values ((now() at time zone 'UTC')::date,1)
 on conflict(day) do update set credits=u.credits+1 where u.credits<2000;
 return found;
end; $$;
revoke all on function public.reserve_geoapify_credit() from public,anon,authenticated;
grant execute on function public.reserve_geoapify_credit() to service_role;
-- Preserve old cache rows but exclude them from new provider queue.
create or replace function public.claim_nearby_job(p_token uuid)
returns setof public.nearby_discovery_cache language plpgsql set search_path='' as $$
begin
 perform pg_advisory_xact_lock(82341012);
 if exists(select 1 from public.nearby_discovery_cache where lease_token is not null and retry_after>now()) then return; end if;
 return query update public.nearby_discovery_cache c set lease_token=p_token,retry_after=now()+interval '90 seconds',attempts=c.attempts+1
 where c.cache_key=(select q.cache_key from public.nearby_discovery_cache q where q.cache_key like 'v2:%' and q.retry_after<=now() and (q.fetched_at is null or q.fetched_at<now()-interval '7 days') order by q.retry_after,q.queued_at limit 1) returning c.*;
end; $$;
commit;

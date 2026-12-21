-- Apply after migration 12. Stop old development server before applying.
alter table public.nearby_discovery_cache add column if not exists attempts integer not null default 0, add column if not exists last_error text, add column if not exists queued_at timestamptz not null default now();
-- Old leases are safe to expire once the old application is stopped.
update public.nearby_discovery_cache set lease_token=null, retry_after=now() where lease_token is not null;
create or replace function public.claim_nearby_job(p_token uuid)
returns setof public.nearby_discovery_cache language plpgsql set search_path='' as $$
begin
 perform pg_advisory_xact_lock(82341012);
 if exists(select 1 from public.nearby_discovery_cache where lease_token is not null and retry_after>now()) then return; end if;
 return query update public.nearby_discovery_cache c set lease_token=p_token,retry_after=now()+interval '90 seconds',attempts=c.attempts+1
 where c.cache_key=(select q.cache_key from public.nearby_discovery_cache q where q.retry_after<=now() and (q.fetched_at is null or q.fetched_at<now()-interval '7 days') order by q.retry_after,q.queued_at limit 1) returning c.*;
end; $$;
revoke all on function public.claim_nearby_job(uuid) from public,anon,authenticated;
grant execute on function public.claim_nearby_job(uuid) to service_role;
-- Disable legacy synchronous claim; new API only enqueues.
revoke execute on function public.claim_nearby_discovery(text,uuid) from service_role;

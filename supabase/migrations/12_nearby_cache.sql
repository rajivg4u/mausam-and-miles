-- Public-source OSM data only; never store personal contributions here.
create table if not exists public.nearby_discovery_cache (
  cache_key text primary key,
  places jsonb not null default '[]'::jsonb check (jsonb_typeof(places) = 'array'),
  fetched_at timestamptz,
  retry_after timestamptz not null default '-infinity',
  lease_token uuid
);
alter table public.nearby_discovery_cache enable row level security;
revoke all on public.nearby_discovery_cache from public, anon, authenticated;
grant select, insert, update, delete on public.nearby_discovery_cache to service_role;
-- Atomic global provider cooldown plus per-tile lease across server instances.
create or replace function public.claim_nearby_discovery(p_key text, p_token uuid)
returns boolean language plpgsql set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(82341012);
  if exists(select 1 from public.nearby_discovery_cache where retry_after > now() and lease_token is not null) then return false; end if;
  insert into public.nearby_discovery_cache(cache_key) values(p_key) on conflict do nothing;
  update public.nearby_discovery_cache set retry_after=now()+interval '60 seconds', lease_token=p_token
  where cache_key=p_key and retry_after<=now() and (fetched_at is null or fetched_at<now()-interval '7 days');
  return found;
end; $$;
revoke all on function public.claim_nearby_discovery(text,uuid) from public, anon, authenticated;
grant execute on function public.claim_nearby_discovery(text,uuid) to service_role;

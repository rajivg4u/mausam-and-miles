-- Independent discovery queue. No changes to the Wikipedia records or their queue.
-- Apply after migration 15. Keep mausam-attractions-v4 paused.
begin;
create table if not exists public.geoapify_attraction_jobs (
  tile_y integer not null check (tile_y between 300 and 1900),
  tile_x integer not null check (tile_x between 3400 and 4900),
  radius_km integer not null check (radius_km in (5,10,20,30)),
  stage integer not null default 0 check (stage between 0 and 2),
  status text not null default 'pending' check(status in ('pending','running','completed','failed')),
  requested_at timestamptz not null default now(),
  available_at timestamptz not null default now(),
  refreshed_at timestamptz,
  lease_token uuid,
  lease_until timestamptz,
  attempts integer not null default 0 check (attempts >= 0),
  last_error text,
  primary key(tile_y,tile_x,radius_km)
);
alter table public.geoapify_attraction_jobs enable row level security;
revoke all on public.geoapify_attraction_jobs from public,anon,authenticated;
grant select,insert,update,delete on public.geoapify_attraction_jobs to service_role;
create index if not exists geoapify_attraction_ready_idx on public.geoapify_attraction_jobs(available_at,requested_at)
 where status in ('pending','failed');

-- A rounded 0.02-degree search centre, with 2 km padding at the provider.
-- Repeated UI polling never resets a pending job, failure backoff or live lease.
create or replace function public.enqueue_geoapify_attractions(p_lat float8,p_lon float8,p_radius_km int)
returns text language plpgsql set search_path='' as $$
declare
 y int; x int; s text; a timestamptz;
begin
 if p_lat is null or p_lon is null or p_radius_km is null or
    p_lat not between 6 and 38 or p_lon not between 68 and 98 or p_radius_km not in (5,10,20,30)
 then return 'unsupported'; end if;
 y:=round(p_lat::numeric*50)::int;
 x:=round(p_lon::numeric*50)::int;
 insert into public.geoapify_attraction_jobs(tile_y,tile_x,radius_km) values(y,x,p_radius_km)
 on conflict(tile_y,tile_x,radius_km) do update set
   stage=0,status='pending',requested_at=now(),available_at=now(),attempts=0,last_error=null
 where geoapify_attraction_jobs.status='completed'
   and geoapify_attraction_jobs.refreshed_at < now()-interval '30 days';
 select j.status,j.available_at into s,a from public.geoapify_attraction_jobs j
 where j.tile_y=y and j.tile_x=x and j.radius_km=p_radius_km;
 return case when s='completed' then 'complete' when s='failed' and a>now() then 'delayed' else 'pending' end;
end $$;

-- Serialize Geoapify attraction invocations; recover expired leases.
-- A provider-wide auth/rate-limit error pauses THIS worker's queue until retry.
create or replace function public.claim_geoapify_attraction_job()
returns setof public.geoapify_attraction_jobs language plpgsql set search_path='' as $$
begin
 perform pg_advisory_xact_lock(82341016);
 if exists(select 1 from public.geoapify_attraction_jobs
   where (status='running' and lease_until>now())
   or (status='failed' and available_at>now() and last_error in
      ('Provider HTTP 401','Provider HTTP 403','Provider HTTP 429','Provider configuration missing','Daily budget exhausted')))
 then return; end if;
 return query
 with candidate as (
   select tile_y,tile_x,radius_km from public.geoapify_attraction_jobs
   where (status in ('pending','failed') and available_at<=now())
      or (status='running' and lease_until<=now())
   order by available_at,requested_at,tile_y,tile_x,radius_km limit 1 for update skip locked
 )
 update public.geoapify_attraction_jobs j set status='running',lease_until=now()+interval '3 minutes',
   lease_token=gen_random_uuid(),attempts=j.attempts+1
 from candidate c where (j.tile_y,j.tile_x,j.radius_km)=(c.tile_y,c.tile_x,c.radius_km)
 returning j.*;
end $$;

-- Validate and apply a bounded page only while a valid lease is owned.
-- Existing IDs, manual classifications and unverified records are never overwritten.
-- Same-name sites within ~300 m are treated as likely duplicates, even across providers.
create or replace function public.finish_geoapify_attraction_job(
 p_y int,p_x int,p_radius_km int,p_token uuid,p_rows jsonb,p_error text default null)
returns boolean language plpgsql set search_path='' as $$
declare j public.geoapify_attraction_jobs%rowtype; r record; norm text; cooldown interval;
begin
 select * into j from public.geoapify_attraction_jobs
 where tile_y=p_y and tile_x=p_x and radius_km=p_radius_km
   and status='running' and lease_token=p_token and lease_until>now() for update;
 if not found then return false; end if;
 if p_error is not null then
   cooldown:=case
     when p_error='Daily budget exhausted' then ((date_trunc('day',now() at time zone 'UTC')+interval '1 day 1 minute') at time zone 'UTC')-now()
     when p_error in ('Provider HTTP 401','Provider HTTP 403','Provider configuration missing') then interval '1 day'
     when p_error='Provider HTTP 429' then interval '1 hour'
     else least(interval '1 hour',interval '1 minute'*power(2,least(j.attempts,6)))
   end;
   update public.geoapify_attraction_jobs set status='failed',available_at=now()+cooldown,
     last_error=left(p_error,150),lease_token=null,lease_until=null
   where (tile_y,tile_x,radius_km)=(p_y,p_x,p_radius_km);
   return true;
 end if;
 if p_rows is null or jsonb_typeof(p_rows)<>'array' or jsonb_array_length(p_rows)>20 then
   raise exception 'Invalid attraction page';
 end if;
 for r in select * from jsonb_to_recordset(p_rows)
   as v(source_id text,name text,category text,latitude float8,longitude float8)
 loop
   if r.source_id is null or length(r.source_id) not between 1 and 512
      or r.name is null or length(btrim(r.name)) not between 1 and 200 or r.category is null
      or r.category not in ('temple','religious','museum','park','beach','viewpoint','monument','historic','attraction','nature','zoo','theme_park')
      or r.latitude is null or r.longitude is null or r.latitude not between -90 and 90 or r.longitude not between -180 and 180
   then continue; end if;
   if 6371.0*2*asin(least(1.0,sqrt(power(sin(radians(r.latitude-p_y/50.0)/2),2)
      +cos(radians(r.latitude))*cos(radians(p_y/50.0))*power(sin(radians(r.longitude-p_x/50.0)/2),2)))) > p_radius_km+2
   then continue; end if;
   norm:=lower(regexp_replace(r.name,'[^[:alnum:]]+','','g'));
   if norm='' then continue; end if;
   if exists(select 1 from public.attraction_import_exclusions e where e.source='geoapify' and e.source_id=r.source_id)
   then continue; end if;
   if exists(select 1 from public.attractions a
      where a.latitude between r.latitude-0.004 and r.latitude+0.004
        and abs(a.longitude-r.longitude)<=0.004
        and lower(regexp_replace(a.name,'[^[:alnum:]]+','','g'))=norm
        and 6371.0*2*asin(least(1.0,sqrt(power(sin(radians(a.latitude-r.latitude)/2),2)
            +cos(radians(a.latitude))*cos(radians(r.latitude))*power(sin(radians(a.longitude-r.longitude)/2),2))))<=0.3)
   then continue; end if;
   insert into public.attractions(source,source_id,name,category,latitude,longitude,is_verified)
   values('geoapify',r.source_id,btrim(r.name),r.category,r.latitude,r.longitude,true)
   on conflict(source,source_id) do nothing;
 end loop;
 update public.geoapify_attraction_jobs set
   status=case when j.stage=2 then 'completed' else 'pending' end,
   stage=least(j.stage+1,2),refreshed_at=case when j.stage=2 then now() else refreshed_at end,
   available_at=now(),attempts=0,last_error=null,lease_token=null,lease_until=null
 where (tile_y,tile_x,radius_km)=(p_y,p_x,p_radius_km);
 return true;
end $$;

revoke all on function public.enqueue_geoapify_attractions(float8,float8,int),
 public.claim_geoapify_attraction_job(),
 public.finish_geoapify_attraction_job(int,int,int,uuid,jsonb,text) from public,anon,authenticated;
grant execute on function public.enqueue_geoapify_attractions(float8,float8,int),
 public.claim_geoapify_attraction_job(),
 public.finish_geoapify_attraction_job(int,int,int,uuid,jsonb,text) to service_role;
commit;

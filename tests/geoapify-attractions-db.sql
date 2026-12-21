-- Run in Supabase SQL Editor AFTER applying migration 16, BEFORE enabling the new worker.
-- Rollback-only tests. No production provider calls or persistent fixture data.
begin;
set local lock_timeout='3s';
set local statement_timeout='30s';

do $test$
declare
 y int:=301; x int:=3401; rad int:=5;
 token uuid:=gen_random_uuid(); bad_token uuid:=gen_random_uuid();
 tag text:='geoapify-test-'||gen_random_uuid()::text;
 p_lat float8:=6.02; p_lon float8:=68.02;
 rows jsonb; result text; n int;
begin
 if exists(select 1 from public.geoapify_attraction_jobs where (tile_y,tile_x,radius_km)=(y,x,rad)) then
   raise exception 'Synthetic test tile already exists; stop rather than modifying it';
 end if;
 if not (select relrowsecurity from pg_class where oid='public.geoapify_attraction_jobs'::regclass) then raise exception 'RLS disabled'; end if;
 if has_table_privilege('anon','public.geoapify_attraction_jobs','SELECT') or
    has_table_privilege('authenticated','public.geoapify_attraction_jobs','SELECT') or
    has_function_privilege('anon','public.enqueue_geoapify_attractions(float8,float8,int)','EXECUTE') or
    has_function_privilege('authenticated','public.enqueue_geoapify_attractions(float8,float8,int)','EXECUTE') or
    has_function_privilege('authenticated','public.claim_geoapify_attraction_job()','EXECUTE') or
    has_function_privilege('anon','public.claim_geoapify_attraction_job()','EXECUTE') or
    has_function_privilege('authenticated','public.finish_geoapify_attraction_job(int,int,int,uuid,jsonb,text)','EXECUTE') or
    has_function_privilege('anon','public.finish_geoapify_attraction_job(int,int,int,uuid,jsonb,text)','EXECUTE')
 then raise exception 'Public job permissions detected'; end if;

 result:=public.enqueue_geoapify_attractions(p_lat,p_lon,rad);
 if result is distinct from 'pending' or public.enqueue_geoapify_attractions(p_lat,p_lon,rad) is distinct from 'pending' then
   raise exception 'Enqueue failed';
 end if;
 select count(*) into n from public.geoapify_attraction_jobs where (tile_y,tile_x,radius_km)=(y,x,rad);
 if n<>1 then raise exception 'Duplicate queue record'; end if;
 if public.enqueue_geoapify_attractions(0,0,rad) is distinct from 'unsupported' then raise exception 'Invalid coordinates accepted'; end if;

 update public.geoapify_attraction_jobs set status='running',lease_token=token,lease_until=now()+interval '3 minutes'
 where (tile_y,tile_x,radius_km)=(y,x,rad);
 if public.finish_geoapify_attraction_job(y,x,rad,bad_token,'[]',null) is distinct from false then raise exception 'Invalid lease accepted'; end if;

 insert into public.attractions(source,source_id,name,category,latitude,longitude,is_verified,website)
 values('wikipedia',tag||'-wiki','Synthetic '||tag||' Heritage','historic',p_lat,p_lon,true,'https://en.wikipedia.org/');
 insert into public.attraction_import_exclusions(source,source_id) values('geoapify',tag||'-blocked');
 rows:=jsonb_build_array(
  jsonb_build_object('source_id',tag||'-palace','name','Synthetic '||tag||' Heritage','category','historic','latitude',p_lat,'longitude',p_lon),
  jsonb_build_object('source_id',tag||'-museum','name','Synthetic '||tag||' Museum','category','museum','latitude',p_lat+0.001,'longitude',p_lon),
  jsonb_build_object('source_id',tag||'-museum-duplicate','name','Synthetic '||tag||' Museum','category','museum','latitude',p_lat+0.0011,'longitude',p_lon),
  jsonb_build_object('source_id',tag||'-blocked','name','Synthetic '||tag||' Blocked','category','temple','latitude',p_lat,'longitude',p_lon),
  jsonb_build_object('source_id',tag||'-far','name','Synthetic '||tag||' Far','category','museum','latitude',p_lat+1,'longitude',p_lon)
 );
 if public.finish_geoapify_attraction_job(y,x,rad,token,rows,null) is distinct from true then raise exception 'Finish valid lease failed'; end if;
 if (select count(*) from public.attractions where source='geoapify' and source_id like tag||'%')<>1 then raise exception 'Filtering/deduplication failed'; end if;
 if not exists(select 1 from public.attractions where source='geoapify' and source_id=tag||'-museum' and is_verified) then raise exception 'New attraction missing'; end if;
 if not exists(select 1 from public.attractions where source='wikipedia' and source_id=tag||'-wiki' and category='historic' and is_verified) then raise exception 'Existing attraction altered'; end if;
 if not exists(select 1 from public.geoapify_attraction_jobs where (tile_y,tile_x,radius_km)=(y,x,rad) and stage=1 and status='pending' and lease_token is null) then raise exception 'Stage transition failed'; end if;

 -- Finish the last stage as an empty successful search; inspect cache reuse.
 update public.geoapify_attraction_jobs set stage=2,status='running',lease_token=token,lease_until=now()+interval '3 minutes'
 where (tile_y,tile_x,radius_km)=(y,x,rad);
 if public.finish_geoapify_attraction_job(y,x,rad,token,'[]',null) is distinct from true then raise exception 'Empty final stage failed'; end if;
 if public.enqueue_geoapify_attractions(p_lat,p_lon,rad) is distinct from 'complete' then raise exception 'Fresh cache incorrectly requeued'; end if;
end
$test$;
select 'Attraction queue / permissions / lease / source preservation / dedup / radius / cache' as test,'PASS' as result;
rollback;

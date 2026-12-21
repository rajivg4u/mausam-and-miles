-- Optional rollback-only test: no HTTP calls or real data changes.
-- Run as one script, preferably during a quiet period. Do not remove ROLLBACK.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '30s';
create temporary table progress_tests (test text, passed boolean) on commit drop;
do $test$
declare
  y int := 301; x int := 3401; rad int := 5;
  lat float8 := 6.02; lon float8 := 68.02;
  r record;
  step_no int;
begin
  if exists(select 1 from public.geoapify_attraction_jobs j where (j.tile_y,j.tile_x,j.radius_km)=(y,x,rad)) then
    raise exception 'Synthetic test tile exists; stopping without modifying it';
  end if;

  if has_function_privilege('anon','public.enqueue_geoapify_attractions_with_progress(float8,float8,int)','EXECUTE')
     or has_function_privilege('authenticated','public.enqueue_geoapify_attractions_with_progress(float8,float8,int)','EXECUTE')
     or not has_function_privilege('service_role','public.enqueue_geoapify_attractions_with_progress(float8,float8,int)','EXECUTE') then
    raise exception 'Unexpected RPC permissions';
  end if;
  insert into progress_tests values ('Restricted function access',true);

  select * into r from public.enqueue_geoapify_attractions_with_progress(lat,lon,rad);
  if r.discovery_status <> 'pending' or r.completed_stages <> 0 or r.total_stages <> 3 then raise exception 'Initial progress failed'; end if;
  insert into progress_tests values ('New job: 0 percent',true);

  for step_no in 1..2 loop
    update public.geoapify_attraction_jobs set stage=step_no where (tile_y,tile_x,radius_km)=(y,x,rad);
    select * into r from public.enqueue_geoapify_attractions_with_progress(lat,lon,rad);
    if r.discovery_status <> 'pending' or r.completed_stages <> step_no or r.total_stages <> 3 then raise exception 'Stage progress incorrect'; end if;
    insert into progress_tests values ('Pending stage '||step_no||': exact completed stage count',true);
  end loop;

  update public.geoapify_attraction_jobs set status='failed',available_at=now()+interval '5 minutes',last_error='Test only' where (tile_y,tile_x,radius_km)=(y,x,rad);
  select * into r from public.enqueue_geoapify_attractions_with_progress(lat,lon,rad);
  if r.discovery_status <> 'delayed' or r.completed_stages <> 2 then raise exception 'Delayed stage lost progress'; end if;
  insert into progress_tests values ('Delayed job retains two completed stages',true);

  update public.geoapify_attraction_jobs set status='completed',refreshed_at=now(),last_error=null where (tile_y,tile_x,radius_km)=(y,x,rad);
  select * into r from public.enqueue_geoapify_attractions_with_progress(lat,lon,rad);
  if r.discovery_status <> 'complete' or r.completed_stages <> 3 then raise exception 'Completion not 100 percent'; end if;
  insert into progress_tests values ('Completed job: 100 percent',true);

  update public.geoapify_attraction_jobs set refreshed_at=now()-interval '31 days' where (tile_y,tile_x,radius_km)=(y,x,rad);
  select * into r from public.enqueue_geoapify_attractions_with_progress(lat,lon,rad);
  if r.discovery_status <> 'pending' or r.completed_stages <> 0 then raise exception 'Old cache did not reset'; end if;
  insert into progress_tests values ('Stale cache requeues at zero',true);

  select * into r from public.enqueue_geoapify_attractions_with_progress(0,0,rad);
  if r.discovery_status <> 'unsupported' or r.completed_stages is not null then raise exception 'Unsupported coordinates not handled'; end if;
  insert into progress_tests values ('Unsupported location has no percentage',true);

  if (select count(*) from public.geoapify_attraction_jobs j where (j.tile_y,j.tile_x,j.radius_km)=(y,x,rad)) <> 1 then raise exception 'Duplicate jobs created'; end if;
  insert into progress_tests values ('Repeated polling did not create duplicate jobs',true);
end;
$test$;
select test,passed from progress_tests order by test;
rollback;

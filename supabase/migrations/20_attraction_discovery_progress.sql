-- V4.3.4.3.2.2.9.2 — expose the existing queue's completed stage count.
-- No table, worker, credit limit, cron, or original RPC changes.
begin;

create or replace function public.enqueue_geoapify_attractions_with_progress(
  p_lat float8, p_lon float8, p_radius_km int
)
returns table (discovery_status text, completed_stages integer, total_stages integer)
language plpgsql security invoker set search_path = ''
as $fn$
declare
  v_status text;
  v_job public.geoapify_attraction_jobs%rowtype;
begin
  -- Reuse the existing deduplication, stale-refresh and validation logic.
  v_status := public.enqueue_geoapify_attractions(p_lat, p_lon, p_radius_km);
  if v_status = 'unsupported' then
    return query select 'unsupported'::text, null::integer, 3;
    return;
  end if;

  -- Same rounded tile formula as the existing enqueue function.
  select j.* into v_job
  from public.geoapify_attraction_jobs j
  where j.tile_y = round(p_lat::numeric * 50)::int
    and j.tile_x = round(p_lon::numeric * 50)::int
    and j.radius_km = p_radius_km;

  if not found then
    return query select 'delayed'::text, null::integer, 3;
    return;
  end if;

  -- The worker's stage is zero-based: stage 2 pending/running means
  -- two stages done. Only status=completed means the last stage is done.
  return query select
    case
      when v_job.status = 'completed' then 'complete'
      when v_job.status = 'failed' and v_job.available_at > now() then 'delayed'
      else 'pending'
    end,
    case when v_job.status = 'completed' then 3 else v_job.stage end,
    3;
end;
$fn$;

revoke all on function public.enqueue_geoapify_attractions_with_progress(float8,float8,int)
  from public, anon, authenticated, service_role;
grant execute on function public.enqueue_geoapify_attractions_with_progress(float8,float8,int)
  to service_role;

commit;

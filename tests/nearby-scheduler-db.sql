-- Read-only production verification. Run after migration 18.
select jobid, jobname, schedule, active,
       command like '%v2:%' as v2_filter_present,
       command like '%lease_token is not null%' as lease_filter_present
from cron.job
where jobname in ('mausam-attractions-v4', 'mausam-nearby-v4', 'mausam-geoapify-attractions')
order by jobid;

select split_part(cache_key, ':', 1) as cache_version,
       count(*) as total_records,
       count(fetched_at) as fetched_records,
       count(*) filter (where retry_after <= now()
         and (fetched_at is null or fetched_at < now() - interval '7 days')) as eligible_for_processing
from public.nearby_discovery_cache
group by 1 order by 1;

select exists (
  select 1 from public.nearby_discovery_cache q
  where q.cache_key like 'v2:%'
    and q.retry_after <= now()
    and (q.fetched_at is null or q.fetched_at < now() - interval '7 days')
) and not exists (
  select 1 from public.nearby_discovery_cache c
  where c.lease_token is not null and c.retry_after > now()
) as nearby_worker_should_run;

-- Only this cron job; allow at least two scheduled minutes to pass.
select d.jobid, d.status, d.start_time, d.return_message
from cron.job_run_details d
join cron.job j on j.jobid = d.jobid
where j.jobname = 'mausam-nearby-v4'
order by d.start_time desc limit 5;

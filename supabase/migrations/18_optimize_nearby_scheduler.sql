-- V4.3.4.3.2.2.8: align the existing nearby cron job with
-- public.claim_nearby_job(uuid) from migration 15.
-- No cache rows, credit counters, secrets or other jobs are changed.
begin;

do $migration$
declare
  v_job_id bigint;
begin
  select jobid into strict v_job_id
  from cron.job where jobname = 'mausam-nearby-v4';

  -- Update only the command; keep the existing owner, database,
  -- job ID, schedule and active state.
  perform cron.alter_job(v_job_id, command := $job$
    select net.http_post(
      url := (select decrypted_secret from vault.decrypted_secrets
              where name = 'nearby_worker_url' limit 1),
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-worker-token', (select decrypted_secret from vault.decrypted_secrets
                           where name = 'attractions_worker_token' limit 1)
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 60000
    )
    where exists (
      select 1 from public.nearby_discovery_cache q
      where q.cache_key like 'v2:%'
        and q.retry_after <= now()
        and (q.fetched_at is null or q.fetched_at < now() - interval '7 days')
    )
      and not exists (
        select 1 from public.nearby_discovery_cache c
        where c.lease_token is not null and c.retry_after > now()
      );
  $job$);
end;
$migration$;

commit;

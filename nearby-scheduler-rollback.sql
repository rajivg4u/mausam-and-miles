-- OPTIONAL ROLLBACK ONLY. Restores the old migration 14 command.
-- Do not execute during normal installation or verification.
begin;
do $migration$
declare
  v_job_id bigint;
begin
  select jobid into strict v_job_id from cron.job
  where jobname = 'mausam-nearby-v4';
  perform cron.alter_job(v_job_id, command := $job$
 select net.http_post(url := (select decrypted_secret from vault.decrypted_secrets where name='nearby_worker_url' limit 1),headers := jsonb_build_object('Content-Type','application/json','x-worker-token',(select decrypted_secret from vault.decrypted_secrets where name='attractions_worker_token' limit 1)),body := '{}'::jsonb,timeout_milliseconds := 60000)
 where exists(select 1 from public.nearby_discovery_cache where retry_after<=now() and (fetched_at is null or fetched_at<now()-interval '7 days'));
  $job$);
end;
$migration$;
commit;

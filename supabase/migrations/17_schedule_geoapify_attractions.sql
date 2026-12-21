-- Run only after deploying and manually testing the new function.
-- Create Vault secret geoapify_attractions_worker_url with the new Edge Function URL first.
-- Existing nearby cron remains untouched; keep the Wikipedia cron paused.
begin;
select cron.schedule('mausam-geoapify-attractions','* * * * *',$job$
 select net.http_post(
   url := (select decrypted_secret from vault.decrypted_secrets where name='geoapify_attractions_worker_url' limit 1),
   headers := jsonb_build_object('Content-Type','application/json','x-worker-token',
      (select decrypted_secret from vault.decrypted_secrets where name='attractions_worker_token' limit 1)),
   body := '{}'::jsonb,timeout_milliseconds := 60000)
 where exists(select 1 from public.geoapify_attraction_jobs
   where (status in ('pending','failed') and available_at<=now()) or (status='running' and lease_until<=now()))
 and not exists(select 1 from public.geoapify_attraction_jobs
   where (status='running' and lease_until>now())
    or (status='failed' and available_at>now() and last_error in
      ('Provider HTTP 401','Provider HTTP 403','Provider HTTP 429','Provider configuration missing','Daily budget exhausted')))
 and exists(select 1 from vault.decrypted_secrets where name='geoapify_attractions_worker_url')
 and exists(select 1 from vault.decrypted_secrets where name='attractions_worker_token');
$job$);
-- Leave inactive until user approves the test results.
select cron.alter_job(jobid,active:=false) from cron.job where jobname in ('mausam-attractions-v4','mausam-geoapify-attractions');
commit;

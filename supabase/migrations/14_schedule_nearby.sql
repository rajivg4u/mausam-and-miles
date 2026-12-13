-- Deploy nearby-worker first. Create Vault secret nearby_worker_url with its full URL.
select cron.schedule('mausam-nearby-v4','* * * * *', $job$
 select net.http_post(url := (select decrypted_secret from vault.decrypted_secrets where name='nearby_worker_url' limit 1),headers := jsonb_build_object('Content-Type','application/json','x-worker-token',(select decrypted_secret from vault.decrypted_secrets where name='attractions_worker_token' limit 1)),body := '{}'::jsonb,timeout_milliseconds := 60000)
 where exists(select 1 from public.nearby_discovery_cache where retry_after<=now() and (fetched_at is null or fetched_at<now()-interval '7 days'));
$job$);

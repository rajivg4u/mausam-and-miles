# V4.3.4.3.2.2.7 — Geoapify tourist attractions

Baseline: V4.3.4.3.2.2.6.2 (13d39da). This is a replacement-file patch, not a full Next.js project. Existing nearby restaurant/rest discovery, journey planning, weather and authentication are unchanged.

## What changes
* The authenticated /api/places endpoint still returns the same array of cached attractions. A response header indicates discovery status. Geoapify jobs are queued separately from Wikipedia; previous data and saved IDs are preserved.
* Three bounded category searches: heritage and sights; museums, parks and family activities; beaches, viewpoints and nature. India only. Rounded 0.02-degree centres, 2 km provider padding, exact requested-radius filtering via existing nearby_attractions RPC (which rounds displayed distance to 0.1 km).
* Each invocation makes at most one Places API request with limit=20; up to three successful stages per location/radius in a 30-day cache window. Retries may consume additional reserved credits. Both workers reserve from migration 15's shared 2,000/day UTC budget. Empty successful searches are cached; provider failures are not success. Auth, rate-limit and budget failures temporarily suspend the new attraction queue only.
* Named, classified locations are inserted with source='geoapify' and the provider place ID. Existing records (including unverified records) are not changed. Exact source IDs, normalized same-name locations within 300 m, and Geoapify-specific exclusion entries are skipped. This heuristic is not a guarantee of real-world identity. Previously deleted cross-provider exclusions cannot be matched without coordinates; use the new source-specific exclusion if needed.
* The existing Explore Places cards/map show cached results immediately, then poll at most nine requests over four minutes, cancelling on city/radius changes. No repeated refresh button is added. The existing Refresh button can restart discovery checks. Provider attribution is in the footer.
* The new data is provider-discovered, not independently inspected. Existing is_verified means accepted for display, not physical verification. Results are a bounded sample (not exhaustive), with no live access/price/opening-hours verification. Existing records are not updated or deleted upon re-discovery, to protect prior manual changes and saved IDs. Route-aware attraction selection is not included.

## 1. Local files
Stop npm dev (Ctrl+C). Copy the patch into the project root, preserving paths; do not replace the entire project folder. Check `git status --short`, then `npm run build`. The uploaded archive lacked package.json, lockfile, tsconfig.json and Next/ESLint configs. Use your actual local project (with those files). Before production, verify they are tracked using `git ls-files package.json package-lock.json tsconfig.json next.config.ts` and inspect .gitignore; do not commit .env.local or keys.

## 2. Database validation (Supabase SQL Editor)
Keep the existing Wikipedia worker (mausam-attractions-v4) paused. Nearby worker may stay active. Run **supabase/migrations/16_geoapify_attractions.sql** once; then run **tests/geoapify-attractions-db.sql** in a fresh SQL Editor tab. Expect a PASS row and ROLLBACK. If any statement fails, stop and share only the error (not secrets). No provider credits used by the rollback test.

Useful baseline counts:
```sql
select source, count(*) as total, count(*) filter(where is_verified) as displayable
from public.attractions group by source order by source;
select jobid,jobname,active from cron.job where jobname like 'mausam-%';
```

## 3. Deploy and test the NEW Edge Function
Create **geoapify-attractions-worker** using supabase/functions/geoapify-attractions-worker/index.ts. Legacy JWT verification must be OFF because cron/manual calls use the existing x-worker-token header; the function rejects requests without the existing ATTRACTIONS_WORKER_TOKEN. The existing GEOAPIFY_API_KEY secret is reused. Do not create additional API keys, disclose secrets, redeploy nearby-worker or reactivate the Wikipedia worker.
In Supabase Vault add secret name **geoapify_attractions_worker_url** containing the new function URL (https://<project-ref>.supabase.co/functions/v1/geoapify-attractions-worker). Do not duplicate an existing name.

Start npm dev and log in; choose a location in Explore Places, e.g. Mysuru, and a 10 km radius. This creates a job. You can also enqueue exactly one test via:
```sql
select public.enqueue_geoapify_attractions(12.2958,76.6394,10);
```
Check the job (other UI locations may also be queued):
```sql
select tile_y,tile_x,radius_km,stage,status,attempts,last_error,
       refreshed_at,lease_token is not null as lease_present
from public.geoapify_attraction_jobs order by requested_at;
select day,credits from public.geoapify_usage order by day desc limit 3;
```
Invoke once in SQL Editor, then wait for a result. Do not paste or reveal tokens:
```sql
select net.http_post(
 url := (select decrypted_secret from vault.decrypted_secrets where name='geoapify_attractions_worker_url'),
 headers := jsonb_build_object('Content-Type','application/json','x-worker-token',
  (select decrypted_secret from vault.decrypted_secrets where name='attractions_worker_token')),
 body := '{}'::jsonb, timeout_milliseconds := 60000
) as request_id;
```
Use its returned request ID to query status:
```sql
select id,status_code,timed_out,error_msg,content from net._http_response
where id = 123; -- replace 123 with the returned request ID
```
Expect more / more / completed across three successful invocations of the same job; the returned accepted count is normalized candidates, not guaranteed inserts. An idle result can mean no eligible jobs or a cooldown. Repeat only after checking job state; do not repeatedly call against rate limits or auth errors.
```sql
select source,count(*) as total,count(*) filter(where is_verified) as displayable
from public.attractions group by source order by source;
select name,category,latitude,longitude
from public.attractions where source='geoapify' order by id desc limit 20;
```
Refresh Explore Places; verify existing places, new named results, no duplicate attraction in the same area, appropriate filters, map markers, saved places and no false empty message while discovery is queued. Repeat at the same centre/radius and check no new job/credits for a fresh completed search. Compare the original Wikipedia count with baseline. Re-test journey planning and smart stops.

## 4. Scheduling (only after manual tests)
Run migration 17 to register the cron schedule in inactive state. Review with the user before activation:
```sql
select jobid,jobname,schedule,active from cron.job where jobname like 'mausam-%';
-- After approval ONLY:
select cron.alter_job(jobid,active:=true)
from cron.job where jobname='mausam-geoapify-attractions';
```
Observe usage and job states. Limit=20 is consistent with the provider's documented credit billing (one credit per 20 results); reservations are conservative and do not account for requests outside these workers. Check the provider dashboard and free-plan terms before production. Provider docs: https://apidocs.geoapify.com/docs/places/ and https://www.geoapify.com/places-api/.

## 5. Rollback / scope
Pause only the new cron and restore the two changed application files from 13d39da. Keep Wikipedia cron paused as before. Migration 16 and imported records can safely remain; do not delete previous data. Do not activate or deploy anything to production from this patch until build, SQL validation and user acceptance pass. Existing provider attribution applies; evaluate broader data licensing and operational controls before release.

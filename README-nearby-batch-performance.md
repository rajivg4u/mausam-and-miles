# V4.4.4.2 – Centralised batch nearby recommendations

Apply on top of V4.4.4.1 on feature/v4.4-performance. This is an incremental ZIP,
not a full project. Existing uncommitted V4.4.4.1 files are expected.

## What changes?
- POST /api/recommendations/nearby/batch accepts up to 15 stops per request.
  For a 12-stop view, 12 separate initial requests become one. More than 15 stops
  are split into sequential batches. Only one nearby batch is in flight per page.
- One verified user authentication and one weighted quota admission per batch.
  Each unique exact coordinate/category costs one of the existing 30 lookups per
  60 seconds. No new allowance. Old GET and new POST share the same DB counter.
- One owner-RLS personal lookup (fallback to per-category queries only if the union
  was capped), one external cache lookup for all needed rounded keys and one
  missing-key enqueue. Existing ranking, 15 km limit, personal priority, duplicate
  filtering and background worker/provider credit controls remain unchanged.
- Results are retained in memory for the current account and journey; direction
  changes keep completed results, and inactive stops are not polled. New journey,
  logout or account change discards them. Saving a contribution invalidates them.
- Only partial responses are retried, at 45 seconds or later. 429 responses respect
  Retry-After for the entire controller, with jitter; attempts remain bounded at 10.
- Server-Timing reports auth, quota, personal, nearby and app (duplicate personal
  metric only if fallback was required). The app metric includes its substeps.
- The existing individual GET endpoint is still available for older clients.
- No routing, forecast, schedule, adaptive checkpoint, map colouring, weather cache,
  provider-worker or Vercel setting changes. No package/dependency or environment
  changes.

## Database prerequisite – apply before testing the new app
1. Prefer a staging Supabase project if available. If using shared production
   Supabase, note that this is an additive migration, compatible with the current
   production application. It creates a function only; existing tables, records,
   quotas, grants and worker jobs are not altered. No production deploy is needed.
2. In the SQL Editor run the entire file
   supabase/migrations/21_nearby_batch_rate_limit.sql. Migration 19 must already exist.
3. Run tests/nearby-batch-db.sql (read-only), expect:
   anon_execute=false, authenticated_execute=false, service_role_execute=true,
   security_definer=true, search_path empty.
4. Optional staging/quiet-window test: tests/nearby-batch-behaviour.sql rolls back its
   changes, but briefly locks one existing user's nearby counter. Not required
   on an active production database. It checks compatibility with legacy GET and
   the shared allowance. Do not run it concurrently with a user's live tests.
If migration 21 is not present, the new batch endpoint fails closed with HTTP 503.

## Local testing
Stop the local dev server. Extract the ZIP into the existing repository root,
preserve folders and overwrite matching files. No need to change branches.
Run in PowerShell:
```powershell
node --test tests/nearby-batch.test.mjs tests/performance-requests.test.mjs tests/journey-performance.test.mjs
node --test
npm run build
npm run dev -- --port 3000
```
1. Login, use the same departure, route and settings as V4.4.4.1. Test Bapatla–
   Tirupati one-way and the same longer round trip.
2. In DevTools Network > Fetch/XHR, clear prior requests. Observe route, weather
   and the new POST /api/recommendations/nearby/batch.
3. Initially expect one batch for up to 15 visible suggested stops. Its Payload
   has lookups; Response shows individual results with separate partial flags.
   A partial response is not necessarily an error: the worker may still be
   discovering places. Wait at least 45 seconds without switching views.
   Only partial (or rate-limited) active stops should be requested again.
4. Switch Outbound -> Return -> Full Journey -> Outbound. Completed, unchanged
   stop lookups should not repeat during the current journey. New lookups may
   trigger a batch. An in-flight request may finish after switching views.
5. Change break preferences, dismiss/restore stops, save a personal contribution,
   refresh weather and sign out. Check ranking, labels, distances, map locations,
   contribution controls and disappearance of previous private results on sign-out.
6. Inspect Server Timing for the first batch and one poll. Compare nearby request
   count, total duration, stalled and server timings with the same route/settings
   in V4.4.4.1. Retain the weather accuracy checks, including full route forecast
   coverage and outbound/inbound times. A failed or far-future forecast is not
   to be treated as a known weather condition.
Then share Network/Timing screenshots. Do not merge main until Preview tests pass.

## Limits and verification
The 12-to-1 example is a request-count improvement proved with mocked inputs, not
a guarantee of response time or reduced external provider credits. One batch takes
time to return and is deliberately bounded to 15 stops; completed results stay
cached for the same journey rather than being refreshed on every direction change.
Background discovery still works asynchronously; pending results can take several
poll cycles. Existing provider credit limits remain in the worker. Local mocked
tests and embedded PostgreSQL checks passed, but the live Supabase, Vercel and
browser integration must be confirmed by you. No production changes were made.

## Rollback
Revert only the V4.4.4.2 code changes (retain V4.4.4.1). The legacy GET remains
unchanged, so the additive migration may safely remain. If removing the function
is necessary, first make sure all deployed builds have reverted to the legacy
endpoint, then run DROP FUNCTION IF EXISTS public.consume_nearby_batch_rate_limit(uuid,integer);
in the correct DB. Never drop or reset the shared counters.

# V4.4.4.3 – Road geometry caching and route timing diagnostics

Apply on top of V4.4.4.2 on feature/v4.4-performance. This is a patch, not a full
project. V4.4.4.1 and V4.4.4.2 changes must already be present. The existing
migration 21 for batch nearby recommendations must remain installed; this patch
does not require any new database migration.

## What is cached?
- Only successfully validated ORS road leg coordinates, metres and driving
  seconds, in private server-instance memory. No personal place names, break
  schedules, checkpoint timings, weather data, completed journey responses or keys.
- The cache is scoped to the verified, quota-admitted account ID (never a user
  ID from the request), plus exact ordered coordinates, provider/profile,
  avoid-tolls choice and transport. Outbound and inbound road geometry are
  independent; the road sequence is never reversed as an approximation.
- Fixed 10-minute validity from insertion (not extended on access), LRU capacity
  24 entries, up to 6 per account and 160,000 stored coordinate pairs total.
  Expired entries are removed during subsequent cache operations; the cache is
  not persisted to any DB, browser storage, shared cache or disk.
- Every request still checks authentication and centralized quota before
  looking at the cache. Private/no-store HTTP response policy remains.
- Updated route names, stop purpose/duration, overnight stay, departure/return
  time and forecast mode are always applied to a newly computed schedule. Smart
  Forecast baseline and adaptive candidate calculation remain unchanged.
- A cache hit adds a journey notice. Road estimates still do not include live
  traffic, so a road result may be reused within the validity window. Larger
  uncacheable roads still calculate normally, and provider failures or malformed
  responses are not cached. No stale fallback after expiry.
- Vercel instances do not necessarily share memory. A cold start, other instance,
  expiry or eviction may require the original provider request. Optional
  ORS_ROUTE_CACHE_ENABLED=false disables the cache. No new setting is mandatory.

## Route diagnostics
Network > Fetch/XHR > route > Timing > Server Timing:
- auth, quota: existing verified user and quota admission.
- outbound_cache / inbound_cache: cache lookup duration (typically 0 ms).
- outbound_provider / inbound_provider: network and provider response headers.
- outbound_decode / inbound_decode: response body transfer and JSON decode.
- outbound_geometry / inbound_geometry: validated road extraction/cache insert.
- outbound_schedule / inbound_schedule: fresh schedule calculation, including
  timed checkpoints using the requested forecast interval.
- outbound / inbound: entire leg operation (substeps included). app: entire
  handler. Do not sum parent and child metrics.
- On a hit, provider, decode and geometry metrics are absent; schedule is still
  present. The existing route response shape is maintained, with a hit notice.

Original ORS request options including instructions:true remain unchanged.
Return validity is checked against newly calculated outbound arrival before even
looking up the inbound route. Route geometry, map colouring and weather engine
are not simplified. The provider attribution footer has been clarified to label
the route data licence (not the application's source licence).

## Local install and tests (PowerShell)
1. Stop the local dev server. Confirm feature/v4.4-performance and V4.4.4.2 applied.
2. Extract the ZIP into the existing project root, preserving folders.
3. Run:
   ```powershell
   node --test tests/journey-road-cache.test.mjs tests/journey-performance.test.mjs tests/api-rate-limit.test.mjs
   node --test
   npm run build
   npm run dev -- --port 3000
   ```
4. Login and plan the same longer round trip from the previous test. The first
   request normally misses the cache. Capture route and Server Timing.
5. Within 10 minutes change only departure date/time, a stop's break duration,
   or the forecast detail level and click Plan my journey again. If the same
   server instance is warm, the unchanged road leg should hit the cache.
   Check both the new journey arrival times AND weather checkpoint arrival times.
   Compare route timings; a provider call should no longer appear for hit legs.
6. Test an overnight stop and change its resume time. Verify outbound/return
   schedule, weather colours, smart recommendations and map locations.
7. Alter a planned stop location, reorder stops or change avoid-tolls; expect a
   new provider request for the changed leg. Try an invalid early return (must
   reject, without a return provider call). Sign out; route requests must deny
   anonymous access and a separate account must not reuse your road cache.
8. Compare same-conditions cold and warm measurements in Preview after local
   validation. Do not merge main yet.

## Validation and limits
Offline tests verify geometry and schedule consistency, cache hit/miss, expiry,
size and account isolation, current stop names, time/duration/resume changes,
Standard/Detailed/Smart sampling, provider error and validation, both route legs,
auth and quota. The existing weather and nearby tests continue to pass. They
do not perform real network requests. Next.js dependency lockfile is unchanged;
build validated in the existing test environment. No production deployment.

Provider reference: the current hosted ORS API uses the HeiGIT endpoint and
their support forum identifies the returned data license as CC BY-SA 4.0:
https://playground.heigit.org/
https://ask.openrouteservice.org/t/does-cc-by-sa-4-0-cover-self-hosted-results-and-what-counts-as-results/8286
The current terms page is https://account.heigit.org/info/tos; its full text
was not readable during verification. Check the account's applicable caching/
retention terms before deploying the cache publicly; the optional disabled
setting retains original per-request provider behavior and detailed timing.
No persistent cache or expanded collection of user travel records is introduced.

## Rollback
Disable reuse via ORS_ROUTE_CACHE_ENABLED=false and restart/redeploy, or revert
only this patch's code on the feature branch. Preserve the V4.4.4.2 batch migration
and preceding performance fixes. No database rollback is needed.

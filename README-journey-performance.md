# V4.4.4.1 - Journey planning performance and timing diagnostics

Baseline: feature/v4.4-performance at e88d82b (V4.4.3.1).
This is an incremental patch, not a full project or a production release.

## Changes
- Exact POST /api/journey/route and /api/journey/weather skip redundant middleware
  authentication, while retaining each handler's verified Supabase getUser, centralized
  rate limit, refreshed cookie support and private/no-store responses. No other route,
  method or configuration fallback is broadened.
- Journey events and the suggested-stop coordinates are computed once per selected
  journey/preference set and reused by map markers, timeline and recommendation cards.
  Unrelated render updates no longer repeat the event calculation for each stop.
- Add request-local Server-Timing for route, journey forecast and nearby requests.
  No sensitive information, keys, coordinates, user IDs or provider payloads are logged
  in Server-Timing. Authentication and quota denial responses are not instrumented.
- Keep ORS routing, sequential validated return scheduling, adaptive forecast sampling,
  existing cache and 40-location provider batches, background discovery and recommendation
  polling behaviour unchanged. No new API/provider calls, database changes, environment
  variables, dependencies or deployment settings.

## Apply and test
1. Confirm git status and branch: feature/v4.4-performance, clean at e88d82b.
2. Extract the ZIP into the existing project root, preserving directories and replacing
   matching source files. Stop if the checkout has changed independently.
3. Run:
   ```powershell
   node --test tests/journey-performance.test.mjs tests/performance-requests.test.mjs
   node --test tests/*.test.mjs
   npm run build
   npm run dev -- --port 3000
   ```
   If PowerShell does not expand the full suite glob for your Node version:
   ```powershell
   node --test
   ```
4. Login and plan the same Bapatla–Tirupati one-way trip, then the same longer
   Bapatla–Bengaluru/Chennai round trip used for baseline comparison (same stops,
   departure window and preferences). Verify routes, timing, weather colour,
   smart stops and suggestions. Change break settings and switch Outbound/Return/
   Full Journey; check that the timeline, map marker and nearby location agree.
   Refresh journey weather, dismiss and restore a suggestion, and check a planned
   overnight stop. Sign out and verify protected requests are not accessible.
5. With DevTools Network > Fetch/XHR, click each request's Timing tab, scroll down
   to Server Timing and capture the following:
   - POST /api/journey/route: auth, quota, outbound, inbound (if applicable), app.
     outbound/inbound include the ORS call, response JSON and schedule computation.
   - POST /api/journey/weather: auth, quota, forecast (all missing-location provider
     batches; near-zero on a warm cache), app.
   - GET /api/recommendations/nearby: auth, quota, personal (personal query), nearby
     (external cache read and optional enqueue, absent if unnecessary), app.
   app is the overall handler duration; it already includes its measured substeps.
   Cold and warm executions can differ substantially. Compare like-for-like runs
   and capture 3 runs in Preview after local validation.
6. Do not merge to main yet. After successful tests, commit the patch on the feature
   branch and push to update Vercel Preview. Production stays on v4.3.0 until approved.

## Validation / remaining limitations
Offline tests cover authentication, quota, existing response contract, one-way and
round-trip route calls, invalid return, provider error, forecast batches, deduplication,
cache and horizon, and shared event location semantics. They do not make real calls
to Supabase, ORS or Open-Meteo. Server timing is an observation tool, not a guarantee
of latency. Browser and deployed timings need verification. We deliberately retain
background nearby discovery; repeated polling when partial results are returned is
still expected (the worker needs time to complete). Actual speedup must be measured.

To revert prior to committing, restore the changed tracked files from HEAD and remove
only the two new files (this README and tests/journey-performance.test.mjs), provided
you have no unrelated working-tree edits. If already committed, revert that specific
commit on the feature branch.

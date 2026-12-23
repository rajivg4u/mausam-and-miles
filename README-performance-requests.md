# V4.4.1.2 — Search and nearby request optimisation

Baseline: V4.3.0, production merge commit ee0dbeb, branch feature/v4.4-performance.

## Observed before change
The supplied production Network screenshot shows successful geocode requests taking approximately 1.39–2.46 s, plus cancelled autocomplete requests, and three fully visible nearby recommendation requests taking 3.14–4.43 s. These are individual request timings, not page load or complete discovery timings. The complete journey/discovery elapsed time and provider/DB breakdown are not measured.

## Changes
- Shared 500 ms autocomplete debouncing for Explore and journey fields, cancellation of superseded requests, and prevention of overlapping Enter/Search requests. Cache successful city metadata in memory for 10 minutes (empty results for 1 minute); maximum 100 entries, cleared on app logout. No local storage or private user records.
- Only GET /api/geocode and GET /api/recommendations/nearby skip middleware's redundant getUser. Each route still verifies the session with Supabase getUser before provider/database work and still consumes the existing rate limit using the verified user. Middleware retains the existing checks for every other path/method and for missing auth configuration. Handler responses remain private/no-store; route-handler cookies can be updated on refresh.
- Nearby cache reads before inserting. Existing fresh, stale or pending keys avoid a redundant UPSERT. Missing keys are still enqueued using the existing unique key; background processing, retries, credits, distance filtering and personal place precedence are unchanged. A newly queued location remains partial until the background worker supplies results.

No SQL migrations, Supabase function changes, dependency changes, environment changes or production deployment required for this patch.

## Apply locally
1. Confirm the current branch is feature/v4.4-performance and the baseline is ee0dbeb (or review any intervening changes first). Extract the patch into the repository root and replace only the included files.
2. Run:
   - `node --test tests/*.test.mjs`
   - `npm run build`
   - `npm run dev -- --port 3000`
3. On localhost verify guest access behavior and login/OTP, then sign out and log in again. Check that both measured endpoints return 401 for signed-out callers (direct GET to /api/geocode?q=mysuru and /api/recommendations/nearby?lat=15.9&lon=80.47&category=breakfast). Test normal authenticated requests and, with a normal test session, refresh of an expired access token. The middleware still authenticates all other endpoints; existing rate-limit tests must pass.
4. Chrome Network > Fetch/XHR: search Mysuru, repeat the exact search in the same tab within 10 minutes, then use it in a journey input. Expect fewer requests and no new geocode API request on a warm cache hit. Change text quickly during a request; only current results should appear. Press Enter/Search while one request is in flight and verify no duplicate request. Test short two-letter city names, repeated user searches, unsuccessful lookups, Escape, and manual city selection.
5. Plan a previously cached journey; verify nearby places remain correct, and test an uncached stop so it still queues and updates. Verify personal recommendations aren't exposed to other users. Test login/OTP and logout, auth-free API rejection, and session renewal in Preview before production.
6. Compare before/after Network Time with the same device, connection, city/route and cache conditions. Record first and repeat searches separately. Do not expect cold external-provider latency or total background discovery time to disappear in this release.

## Rollback
Revert this patch commit if any regression occurs. No database rollback is needed. Keep the current production deployment untouched until Preview is accepted.

## Offline verification
47/47 JavaScript tests passed (39 existing + 8 targeted). TypeScript and targeted ESLint checks passed. The production build passed using the available dependency installation (Next.js 15.5.31); the baseline lockfile specifies 15.5.29 and was not modified. Run the build against your own locked dependencies before deploying. Live timings, browser interaction and actual session refresh still require local/Preview validation.

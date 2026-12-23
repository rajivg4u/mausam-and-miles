# V4.4.3.1 — Dashboard request optimisation and backend timing

Apply on feature/v4.4-performance after V4.4.2.3. Keep the current
vercel.json Mumbai function region and the running Supabase migrations unchanged.

## Rationale
Latest Preview observations: Chennai weather 1.47 s, Chennai attractions
1.40 s, Bapatla weather 288 ms, Bapatla attractions 894 ms, Bengaluru weather
1.15 s, Bengaluru attractions 536 ms. These are individual Network timings,
not controlled benchmark averages. The initial dashboard still pays for two
remote authentication checks per weather/attractions request: middleware and
the actual route's requireApiUser. Both routes already verify user identity
and consume the rate limit prior to provider or database work.

## Changes
- Add only exact GET /api/weather and /api/places to the existing middleware
  optimisation allowlist. Missing auth configuration still fails closed;
  all other paths and methods retain the original middleware behaviour.
- The routes still use Supabase auth.getUser, verified user ID, fixed scope,
  mandatory centralized rate limiter and route-handler cookie refresh. API
  responses remain private/no-store. No service-role credential goes to the
  browser, no authorisation is inferred from request parameters or cached
  client identity, and authenticated response bodies are not publicly cached.
- Add request-local Server-Timing to authorized dashboard responses. Metrics
  are durations rounded to milliseconds; no user/coordinates/credentials/
  SQL or provider error details. Auth and quota denials preserve their
  existing status, Retry-After and private/no-store headers, without timings.
- Keep Open-Meteo forecast fetch revalidation at 900 seconds. Keep the
  attraction enqueue/progress RPC followed by the nearby-attractions read,
  including the existing legacy-RPC fallback and discovery progress semantics.

No SQL migrations, database settings, secrets, dependencies, worker, credit
limits, or production deployment changes. Further combining database RPCs
into one additive service-role function should be considered after timing
evidence demonstrates worthwhile benefit; don't speculate on its savings.

## How to test locally
1. Check branch feature/v4.4-performance and current working-tree status.
   Extract the patch at the repository root, replacing included files.
2. Run:
   ```powershell
   node --test tests/dashboard-performance.test.mjs
   node --test tests/*.test.mjs
   npm run build
   npm run dev -- --port 3000
   ```
   If wildcards aren't expanded, use
   `node --test (Get-ChildItem tests -Filter '*.test.mjs' | ForEach-Object FullName)`.
3. Before signing in, open these exact GET URLs in a signed-out/private browser:
   - http://localhost:3000/api/weather?lat=13.0827&lon=80.2707
   - http://localhost:3000/api/places?lat=13.0827&lon=80.2707&radius=10
   Both must return 401 and no weather/attraction data. Then sign in and try
   ordinary Explore searches, refreshing only at a reasonable pace. Both
   endpoints must return 200 with correct data. Check logout and sign-in
   again; verify normal session renewal when a test session expires.
4. Test a previously unexplored location. Background queue, cached results,
   delayed retry and progress bar should behave as before.

## Benchmark Preview
Push only the feature branch after successful local tests. Verify function
region bom1 (not build region), then open Chrome DevTools > Network >
Fetch/XHR. Reload the signed-in dashboard, search Bapatla and Bengaluru.
Select a 200 /api/weather or /api/places request and open Timing. Alternatively,
under Headers > Response Headers look for server-timing. Example
`auth;dur=60, quota;dur=45, discovery;dur=80, attractions;dur=30, app;dur=221`
is illustrative only.

| Metric | What is timed |
| --- | --- |
| auth | Server auth client creation and verified getUser |
| quota | existing consume_api_rate_limit network RPC |
| forecast | forecast fetch (cache hit or provider) and JSON decode |
| discovery | discovery queue/progress RPC including legacy fallback if required |
| attractions | nearby attraction RPC and returned data mapping |
| app | total measured route-handler work; excludes middleware/initialization and network travel |

Example timings are not actual measurements. Compare repeat samples for the
same location, device/network and similar warm/cold conditions. Record both
browser total time and Server-Timing values. Browser request time includes
latency not captured by the app metric. A background discovery job can still
take several minutes; faster response time does not mean its worker finishes
faster. Share the Timing screenshots (no need to share auth cookies or headers
containing secrets). If the platform omits Server-Timing, report that rather
than infer the component breakdown.

## Verification
69/69 offline JavaScript tests passed, including seven new dashboard tests
and existing middleware, authentication, rate limit and discovery tests.
Targeted ESLint checks and production build passed in the installed Next.js
15.5.31 environment; the user lockfile (15.5.29) was not changed. Live session
renewal, Vercel header availability and latency improvements remain to be tested
in localhost/Preview.

## Rollback
Revert the V4.4.3.1 commit. No database rollback required.

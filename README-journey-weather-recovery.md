# V4.4.4.3.1 — Journey weather recovery

Apply over V4.4.4.3 on feature/v4.4-performance. This patch contains three
updated source files, one new regression test file and this guide. No database
migration, dependency changes, new keys or configuration changes are required.

## What happened in the reported journey

The first Bapatla–Tirupati plan successfully calculated its road and eight
baseline checkpoints (0–338.3789 km). The journey-weather API returned HTTP 200
with all eight forecasts null, reason "provider" and partial:true. The grey
dashed polyline was the correct representation of unavailable forecasts. A
subsequent plan obtained weather and Smart Forecast refined the route to
11/11 checkpoints. The old handler did not expose the upstream failure type;
the response alone does not prove whether it was transport, provider HTTP,
missing data or a decode problem. This is independent of the road cache.

## Changes

- Display available baseline weather as soon as it arrives, without waiting
  for Smart Forecast refinement. Until data is available, unknown weather
  remains grey/dashed (when Show weather on route is enabled).
- On a transient failure, make at most one automatic recovery API request
  per weather load, after 1.2 seconds. The request contains only missing,
  eligible checkpoint coordinates/distances/arrival timestamps (max 200).
  Successful forecasts are preserved. The budget is shared by the baseline
  and adaptive stages; if the first recovery did not fix everything, offer
  the existing manual Refresh weather button rather than loop.
- Never automatically retry provider/application rate limits, authentication
  or quota-service errors, other non-recoverable errors or a checkpoint
  outside the 16-day UTC forecast window. Abort recovery when the active
  journey is replaced. All API calls still undergo authentication and quota.
- Classify a partial API response with issue: transient, rate_limited or
  unavailable. Log only coarse diagnostic descriptions and numeric provider
  HTTP status, not raw provider responses, URLs or travel coordinates.
- Cache only provider data containing a usable weather code at every
  requested hour for that location. Missing hours do not poison the existing
  15-minute cache; an otherwise valid cached hour can still be used.
- Display a clear partial/unavailable status and last-check time, not a
  claim of a successful forecast check when every forecast is missing.

Existing road geometry, route scheduling, baseline 50 km (Standard/Smart),
25 km Detailed/Smart adaptive intervals, adaptive hazard/variation logic,
provider selection and forecast horizon have not changed. No forecast is
fabricated. The 1.2-second recovery may lengthen a failing load but does not
add a retry to a successful load. It does not force the weather provider to
succeed, nor guarantee 11 checkpoints: adaptive count depends on conditions.

## Local validation (PowerShell)

1. Stop the dev server and extract the ZIP into the existing project root.
   Preserve the folder paths. Do not replace or roll back earlier patches.
2. Run:
   ```powershell
   node --test tests/journey-weather-recovery.test.mjs
   node --test
   npm run build
   npm run dev -- --port 3000
   ```
3. Sign in; use an upcoming Bapatla–Tirupati trip (e.g. 25 December 2026,
   09:30 IST if still upcoming), Smart Forecast and Show weather on route.
   Clear Network > Fetch/XHR and click Plan my journey once.
4. Verify the road appears, then coloured weather sections for available
   forecasts and the final forecast count. If the initial response has all
   missing eligible forecasts and issue:transient, a second weather request
   should occur automatically after the backoff, without another route
   request or another Plan click. A successful baseline can be followed by
   the normal separate adaptive weather request; inspect the payload to
   distinguish recovery from refinement.
5. If the problem recurs, capture the first and subsequent weather Response,
   Payload and Timing tabs plus the on-screen status. If the service remains
   unavailable or rate-limited, grey dashed sections must remain honest.
   Try Refresh weather later. Do not intentionally overload the provider.
6. Change a departure time and verify new arrival timestamps. Verify a longer
   round trip, different forecast modes and manual Refresh weather. Confirm
   no extra route request on a weather-only refresh.
7. Do not commit or merge main until the local behaviour is validated.

## Verification

117 offline JavaScript regression tests passed, including 14 new tests for
the exact eight-null pattern, subsequent success, selective recovery, progress,
persistent outage, malformed responses, cache repair, horizon, rate limiting,
abort, and shared retry budget. No live provider requests or production writes
were used in these tests. The dependency lockfile is untouched. Real provider
reliability and the interactive browser experience require your local check.

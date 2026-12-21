# V4.3.4.3.2.2.9 — API rate limiting and abuse prevention

Baseline: `feature/v4.3-journey-planner`, commit `76a6e80`.

## What changes

The previous nearby endpoint had an in-memory counter. This patch replaces
that counter and protects all eight existing application API routes using
one central Supabase RPC. The already-authenticated live APIs remain
authenticated; the guest landing/preview page and sign-in flow are unchanged.

| Scope | Limit per authenticated user |
| --- | --- |
| journey-route | 10 requests / 60 seconds |
| journey-weather | 20 / 60 seconds |
| nearby-recommendations | 30 / 60 seconds |
| geocode | 60 / 60 seconds |
| weather | 30 / 60 seconds |
| places | 20 / 60 seconds |
| contribution | 10 / 3600 seconds |
| reverse-geocode | 10 / 60 seconds |

These are initial operating thresholds, not provider quota guarantees.
A window starts on its first admitted request and resets after its duration.
Failed/invalid operations that pass the admission gate also count.
Nearby recommendation requests retain their existing validation before
admission. This patch adds a shared two-second admission cooldown for
reverse geocoding, because the public Nominatim service limits aggregate
traffic per application. The gate reduces burst traffic; network scheduling
means it is not a precise guarantee of request arrival spacing. See:
https://operations.osmfoundation.org/policies/nominatim/

The gate stores only an account UUID, scope, window timestamp and counter,
plus one global cooldown timestamp. It records no IP, coordinates, search
text or authentication token. At most eight current counter rows per
account; deletion of the auth account cascades to its counters.
The SQL function uses atomic updates, an empty search path, restricted
execution and RLS-protected tables. Direct client access is denied.
No new dependency, API key, Edge Function or cron change is required.

A rejected API call returns HTTP 429 with Retry-After (seconds) and a
human-readable error. A missing migration, configuration problem or
database outage returns HTTP 503 and does not proceed to the provider.
Nearby recommendation polling respects the cooldown with bounded retries
and jitter. Existing Geoapify 2,000-credit UTC-day controls are unchanged.

## Deployment order

1. Extract the patch into your existing repository root, preserving paths.
   This patch is for the baseline above. Inspect changes with git status.
2. Open Supabase SQL Editor:
   https://supabase.com/dashboard/project/fdogezqfuejubemcohjh/sql/new
3. Run the contents of `supabase/migrations/19_api_rate_limits.sql`
   as the project database administrator. Do this BEFORE starting or
   deploying the new application code. It is transactional and repeatable.
4. Run each query in `tests/api-rate-limits-db.sql` separately. Expect
   both RLS flags true; all direct table-access flags false; RPC execution
   false for anon and authenticated, true for service_role. Function is
   a security definer with an empty search path.
5. Optional rollback-only functional test, best on staging or with no active
   application traffic: run the ENTIRE contents of
   `tests/api-rate-limits-behaviour.sql` in one execution (do not run
   individual statements). It requires two existing registered accounts,
   does not show their IDs and rolls back all counter changes. It can
   briefly lock their counters and the provider gate. Expect 13 PASS rows.
   If a statement errors, run ROLLBACK and investigate before retrying.
6. In the VS Code PowerShell terminal:
   ```
   npm run build
   node --test tests/api-rate-limit.test.mjs
   npm run dev -- --port 3000
   ```
   Keep .env.local unchanged; the existing server-only
   SUPABASE_SERVICE_ROLE_KEY and Supabase URL are required.
7. Smoke-test local app: guest preview, authenticated weather & city search,
   nearby attractions and smart journey planning (outbound/return/full),
   weather refresh, smart stop recommendations, contribution form.
   No need to hit providers repeatedly to test rate limits: the functional
   SQL test changes only temporary transactional counters, and unit tests
   use mocks. Confirm the third read-only SQL query shows relevant counter
   scopes after ordinary UI use.
8. Only after local and live DB validation, commit. Do not deploy yet;
   complete the remaining production-readiness activities.

## Rollback

If the application patch must be rolled back, restore/redeploy the
previous application code FIRST. The new tables/RPC may remain unused,
so there is no need to destroy counter data. Never remove the function
while any deployed app version still depends on it. No other migrations,
existing data, Geoapify credits, or cron commands are modified.

## Validation and limitations

- Local embedded PostgreSQL-compatible PGlite fixture: 13 rollback-only
  functional checks, RLS/role access, repeat migration, account deletion,
  and 40 submitted calls with exactly 20 admitted in the same window.
  The embedded test is a single DB session, not a real multi-session load test.
- Seven application tests using mocked auth, Supabase and provider interfaces.
  These cover HTTP 429, Retry-After, failure closed, auth, identity and all
  eight route integrations.
- Counters limit application requests, not raw API calls, route distance or
  checkpoint count; one allowed journey request can trigger multiple
  provider calls. Account farming, platform/DDoS protection, Auth/OTP
  limits, provider-wide budgets other than Geoapify, and full provider-policy
  compliance remain separate production-readiness review items.
- All live API routes already require login. No new guest restrictions.
  Actual production database permissions, runtime behavior, latency and
  the local Windows build must be verified before release. This patch is
  not a production deployment or guarantee of full security.

Local reconstructed-source production build: Next.js 15.5.31 completed
with all 18 pages, using placeholder environment values and no live
provider calls. All 16 existing attraction/worker tests also passed.
The user's Windows project uses 15.5.29; its own build remains required.

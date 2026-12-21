# V4.3.4.3.2.2.8 — Nearby scheduler optimisation (step 1)

Baseline: feature/v4.3-journey-planner, commit 94cd4dc. Migration 15 limits
the nearby worker to v2 keys. Migration 14's cron command still considers
v1 keys. An old eligible v1 entry can therefore trigger an idle HTTP call
every minute. Migration 18 aligns the cron predicate with the existing
worker claim (including the global active-lease check).

## Apply
1. Copy these files into the project root, preserving paths.
2. Open Supabase SQL Editor for the existing project:
   https://supabase.com/dashboard/project/fdogezqfuejubemcohjh/sql/new
3. Run the migration `supabase/migrations/18_optimize_nearby_scheduler.sql`
   once as the existing cron-owning database role (normally postgres).
   It is transactional and can be rerun. If the named job is missing or
   ambiguous, the migration fails without changes; do not recreate jobs
   automatically.
4. Run `tests/nearby-scheduler-db.sql` (read-only). Run the final query
   again after at least two scheduled minutes.
   - Nearby job retains its original ID, schedule and active status.
   - Both filter flags are true for the nearby job.
   - Given the reported cache state, should_run is false and subsequent
     scheduled runs succeed with 0 rows (no HTTP request).
   - Cache contents remain intact. If legitimate v2 work arrives or a
     seven-day refresh becomes due, the worker may run normally.
5. No Edge Function redeploy, new keys, npm package update or Vercel
   deployment is required for this migration. The cron job still checks
   each minute, but skips unnecessary HTTP invocations. Existing
   claim/credit controls remain unchanged.

## Rollback
If necessary, restore just the original nearby command by running the
existing migration 14 command via cron.alter_job (only the command
parameter). See `nearby-scheduler-rollback.sql`. This restores the
old behavior, including idle calls caused by v1 keys. Do not run unless
rollback is needed. No data restoration is required.

## Verification
The migration and scheduler command have been exercised locally on a
PostgreSQL-compatible PGlite instance with mocked cron, Vault and HTTP
functions. The test harness verifies skipped calls, eligible calls,
cooldowns, global active leases, repeat application and unchanged job
metadata. It does not connect to or change the live Supabase database.
Production verification must be performed separately.

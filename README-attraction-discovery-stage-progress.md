# V4.3.4.3.2.2.9.2 — Real, stage-based discovery progress

Apply over V4.3.4.3.2.2.9.1 (discovery feedback) and the existing
V4.3.4.3.2.2.9 rate-limiting patch.

The bar fills from left to right and advances based on the existing worker
queue, not an elapsed-time estimate. The worker stores a zero-based stage
(0, 1, 2). Only the job status "completed" represents all three stages done.

| Queue state | Progress |
| --- | --- |
| New/pending stage 0 | 0% |
| Stage 1 pending/running | 33% |
| Stage 2 pending/running | 67% |
| Completed | 100% |

The last known percentage remains visible if discovery pauses. The bar
fills over a short width transition, no sweeping/repeating animation;
reduced-motion mode disables the transition. Partial results remain usable.
When an observed discovery completes, a full 100% state remains visible
for about 2.2 seconds before the banner is removed. Already-completed
cached searches have no persistent banner. If stage information is
unavailable, the UI displays status without inventing a percentage.

## Database and compatibility

Migration 20 adds a service-role-only, security-invoker RPC that wraps
the existing enqueue function and returns the job's status and stage count.
The original RPC, tables, worker, leases, cron, credits and rate limits
are unchanged. The normal attraction request still makes two attraction
database RPCs, plus its existing rate-limit check. The existing response
body (array of places) and X-Attractions-Discovery header are preserved;
X-Attractions-Progress is added only when progress is known.
The cache is read after queue status, preventing a completed status from
being returned with a pre-completion snapshot. If migration 20 is absent
in a rolling deployment, missing-function errors fall back to the
original enqueue behavior with an honest unknown percentage.

## Install

1. Extract the ZIP into the repository root. Preserve file paths.
2. In Supabase SQL Editor, apply
   `supabase/migrations/20_attraction_discovery_progress.sql`:
   https://supabase.com/dashboard/project/fdogezqfuejubemcohjh/sql/new
3. Read-only verification:
   ```sql
   select
     has_function_privilege('anon','public.enqueue_geoapify_attractions_with_progress(float8,float8,int)','EXECUTE') as anon_execute,
     has_function_privilege('authenticated','public.enqueue_geoapify_attractions_with_progress(float8,float8,int)','EXECUTE') as authenticated_execute,
     has_function_privilege('service_role','public.enqueue_geoapify_attractions_with_progress(float8,float8,int)','EXECUTE') as service_role_execute;
   ```
   Expected false, false, true. Optional rollback-only functional SQL
   test: `tests/attraction-discovery-progress-db.sql`; execute the whole
   script in one transaction only, preferably during a quiet period.
   It refuses to reuse an existing synthetic test tile and does not call
   any external provider.
4. Stop the development server; run:
   ```powershell
   npm run build
   node --test tests/attraction-discovery-status.test.mjs tests/attraction-discovery-progress.test.mjs tests/api-rate-limit.test.mjs
   npm run dev -- --port 3000
   ```
5. Log in, select one previously unexplored city, watch actual stage
   progress on normal automatic refresh. Stages can be skipped visually
   if they finish between the existing 30-second UI polls. No need to
   repeatedly refresh. Confirm 100% and results on completion. Check a
   cached city and a partially completed search if available.
6. Do not commit until the Windows build and visual verification pass.

No Edge Function redeploy, scheduler changes or extra automatic UI polls
are required. Discovery speed optimisation remains deferred.

## Local validation

Nine rollback-only SQL checks passed in an embedded PostgreSQL-compatible
fixture. Also exercised the actual claim/finish functions through all three
stages, checked SQL role permissions, repeat application and rollback
cleanliness. 23 tests passed (7 component, 9 API, 7 rate limiter). These
tests use mocked API calls or an embedded database; there are no live
Supabase/Geoapify calls. TypeScript checked the reconstructed project.
The Windows production build and live browser verification remain required.

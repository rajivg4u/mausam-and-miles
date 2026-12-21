# V4.3.4.3.2.2.7.1 — Intelligent Attraction Ranking and Quality Controls

Baseline V4.3.4.3.2.2.7, after the Mysuru three-stage discovery test. Apply only the files in this patch over that baseline (no database or worker changes).

## Changes
- Explore Places defaults to **Recommended**, with **Nearest first** available. Existing category filters, scrollable cards, map, saved place IDs, map markers and journey workflow are retained.
- The rank is a deterministic heuristic: attraction category (heritage and museums prioritized over ordinary neighbourhood parks), nature/heritage name hints, a bounded distance penalty, sign-up travel preferences, and current selected-city weather. Missing interests or weather are neutral. Rain/heat can raise potential indoor museums and reduce outdoor prominence. The word “recommended” does not guarantee opening hours, access, popularity, ratings or safety.
- Generic names (such as “View Tower”, “Bird Sanctuary”) and clear category/name inconsistencies (such as a court categorized as a park) are placed at the end in Recommended and labeled “Check place details”. They are still available in both sorting modes and on the map. No records are deleted or excluded permanently. Names are not judged by their language or script. Broad provider category 'attraction' has a lower default priority regardless of language. These are conservative heuristics, not source verification.
- Only relevant preference/weather reasons or review notes are shown in cards. Ranking never triggers another provider request, changes the database, or creates a new route.
- Community ratings are deferred: community_places is not reliably linked to attractions, so ratings must not be inferred or copied by name alone. Later add a reviewed identity link and aggregate only approved public contributions.
- The list ranks the up-to-100 cached displayable candidates already returned by the existing endpoint. It does not expand provider coverage or guarantee city-wide completeness. Manual review of questionable provider records, sourcing and coverage remains necessary before production.

## Apply and validate locally
1. Stop npm dev (Ctrl+C), extract patch into the project root (preserve paths). Do not overwrite .env.local or dependency configuration.
2. Run `git status --short`, `npm run build`. Optional test: `node --test tests/attraction-ranking.test.mjs` (requires Node 22.18+).
3. Run `npm run dev -- --port 3000`, log in and search Mysuru at 10 km.
4. Recommended is default. Meaningful heritage, museum and viewpoint records should generally occur before ordinary parks if present, subject to preferences and weather. Verify “Mysore Court” is down-ranked and labeled for review. Select Nearest first; distances return to ascending order including review candidates.
5. Switch category filters and confirm each map marker/list still corresponds to the filtered results. Check mobile wrapping and keyboard access to the select. Test saved places, one-way/return journey planning and smart stops.
6. Verify Supabase credit usage remains unchanged if no other worker activity occurs. No migration, new key or worker redeployment is required. Keep attractions cron paused until UI/quality review and approval; do not run migration 17 yet.
7. Commit only after user acceptance. Existing source and data are preserved; rollback by restoring app/page.tsx and app/globals.css to V4.3.4.3.2.2.7 and removing the new ranking module/test/README.

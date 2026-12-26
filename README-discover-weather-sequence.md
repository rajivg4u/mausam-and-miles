# V4.4.6.5.3 — Discover weather section order

Apply over V4.4.6.5.2 (commit 782a158).

Discover now displays sections in the following order:
1. Current weather / Weather overview
2. Hourly conditions (Now + next 12 hours)
3. 7-day forecast
4. Weather-based activity recommendations
5. Nearby attractions

This is a JSX section reorder only. The existing forecast logic,
minute-level clock, refresh cadence, weather provider, ordering of
activity cards, layout styles and mobile navigation are unchanged.
The same reading order works on desktop and mobile.

Extract the patch into the project root, replacing app/page.tsx.
Run node --test, npm run build, and npm run dev. Check the order
on desktop and mobile before deploying the feature branch.
No new dependencies, API keys, environment variables or migrations.

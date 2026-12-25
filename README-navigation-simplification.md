# V4.4.5.1 — Simplified navigation; defer trip budget

Apply over V4.4.5 location-first patch (not directly over V4.4 production).
Keep the existing feature/v4.4.5-location branch for this incremental change.
The user approved three navigation destinations: Discover, Plan a Journey,
and Saved Places. The full trip-budget feature is deferred to a later release.

## Changes

- Desktop header and mobile bottom navigation share one AppNavigation
  component and one selected page state. Discover, Plan a Journey and
  Saved Places appear in that order with their corresponding icons and one
  active selection. Guest navigation still requires login.
- Discover retains the location-first prompt, city search, weather and
  attraction discovery. No implicit Chennai default or weather/places calls
  before a location is selected.
- Plan a Journey takes users directly to the existing journey form; the
  unrelated Explore search and marketing heading are not shown there.
  The existing journey route, schedule, weather forecast, smart stops and
  recommendations remain unchanged. Switching away still clears the journey
  as in the previous app. Clicking the already selected tab does not reset it.
- Saved Places displays its list below the common header with no large hero
  or city-search area.
- Removed the standalone budget calculator, its arbitrary transport amounts,
  and the unused optional budget field in additional journey preferences.
  Keep the JourneyDraft API shape unchanged with budget:null. No new budget
  calculator, costing assumptions or costs have been introduced.
- Existing palette, authentication, database, forecast and provider settings
  are unchanged. No new environment variables or migration.

## Apply and test

1. Confirm V4.4.5 already works on your local feature branch and the dev
   server is stopped. Extract the patch at your project root.
2. Run `node --test`, `npm run build`, and `npm run dev`.
3. As a signed-in user, click Discover. Verify permission-allowed and
   permission-denied flows. Check explicit manual city search.
4. Click Plan a Journey from desktop and mobile navigation. Check that the
   active label agrees with the journey form, with no separate budget screen.
   Calculate a one-way or round trip, verify weather colours, checkpoints,
   stops, and independent weather refresh. Clicking the selected nav item
   again must not discard your current form.
5. Click Saved Places. Verify the header and saved list, without the green
   Explore hero. Switch back to Discover. The selected location should still
   be available within the same signed-in session.
6. Log out; verify the guest landing and protected navigation. Repeat mobile
   checks at narrow widths. Only the approved three tabs should appear.
7. Confirm local validation before committing and preview deployment.

## Validation

137 offline regression tests passed, including 7 new navigation tests.
Existing location tests retain their original behavioural coverage; one
source assertion was updated to check the single navigation state.
Navigation component rendered with the real React server renderer. Production
build validated in the existing test environment (Next.js 15.5.31); the
user's dependency lockfile remains unchanged. Actual browser layout and
complete production flows require local/Preview confirmation. No live
provider calls, DB writes, or production deploy were performed.

Future budget design: an optional integrated trip-cost estimate with Travel,
Food, Accommodation, and Activities & Other Expenses; reuse journey details
where available. Not part of this release.

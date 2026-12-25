# V4.4.5 — Location-first Explore Places

Incremental patch for the released V4.4 (main commit 296bfb9). Chennai was
hard-coded as the initial Explore city. It caused weather and nearby discovery
to run for Chennai after sign-in even when the user was elsewhere. No database
migration, secrets, dependency updates or Vercel configuration changes.

## Intended behaviour

- On the first signed-in Discover/Explore visit of the current page session,
  request browser location once. The browser controls its permission prompt.
  A previously granted permission may be reused; a denied permission stays denied.
- While waiting, show "Finding your location" and keep the search input
  available. No weather, attraction or reverse-geocode requests occur until
  the required location is available. No default city or fictitious map marker.
- On grant, keep the permitted GPS coordinates for both weather and nearby
  attractions. Reverse geocoding supplies the display label only. If the
  locality lookup fails or exceeds 8 seconds, use the GPS coordinates as an
  honest label. GPS uses a 15-second positioning timeout; the browser's
  permission prompt itself can remain open until the user decides.
- On denial, device error, timeout, unsupported geolocation, or manual input,
  show instructions to search for a city/town/place. The existing search
  suggestion + explicit Search/Enter confirmation still applies. Do not retry
  automatically after denial. The existing "Use my current location" button
  permits a manual retry (subject to browser permission/settings).
- Manual typing/selection supersedes an in-flight GPS request. Ignore late
  device callbacks and abort an in-flight reverse lookup. Changing away from
  Discover cancels unresolved GPS; logging out or changing account clears
  the previous location. No new location persistence or tracking.
- Starting Plan a Journey without a selected Explore location leaves the
  starting place blank rather than assuming Chennai. Existing selected
  origin behaviour, route engine, timed weather, quota, caching and discovery
  APIs are unchanged.
- Guard weather rendering against the previous city's weather result, so
  changing location does not show old weather under a new city label.

## Local testing (PowerShell)

1. Stop the dev server and confirm `main` is clean and on 296bfb9.
2. Create a feature branch before extracting the patch ZIP at the repository
   root, preserving folders:
   ```powershell
   git checkout main
   git pull --ff-only origin main
   git checkout -b feature/v4.4.5-location
   ```
3. Run:
   ```powershell
   node --test
   npm run build
   npm run dev
   ```
4. Use an existing test user. In Chrome, reset the site's Location permission
   via its site settings so that the browser can ask again. On login to Explore,
   check the permission prompt and the pending message. Do not expect a
   coordinate without permission.
5. Allow access. Check that the actual GPS pin and weather/attraction requests
   use the same coordinates, and that the locality label corresponds to the
   reverse-geocoding result. Browser/OS location accuracy may vary.
6. Reset the permission again, log in/reload and block the request. See the
   "Choose a place to explore" prompt. Network must show **no**
   /api/weather, /api/places or /api/reverse-geocode requests for an assumed city.
   Type Bapatla or another location, choose a suggestion and press Search.
   Requests should start only once you confirm that location.
7. While GPS is pending, type and confirm a manual city. A late GPS response
   must not override it. Try a manual GPS retry after enabling site permission.
8. When no Explore location is selected, switch to Plan a Journey and check
   the empty Starting place input. Select origin and destination and confirm
   route weather still renders. Retest weather-only refresh.
9. Sign out and sign in with another test user. No previous account's selected
   city should appear. Also try mobile layout and unavailable device location.
10. Commit/push the feature branch and test Vercel Preview only after local
    confirmation. Do not merge to main until permission and manual flows pass.

## Validation

130 offline regression tests passed, including 13 new deterministic tests
covering permission grant, denial, unavailable/unsupported, timeouts,
reverse-geocode failure, user intent racing GPS, account switching, StrictMode
effect replay, and guarded weather/places rendering. No live provider calls,
production writes or real location requests were used. The user's lockfile
is unchanged; build validation uses the existing local test environment.
Actual browser permission prompts and production UI require the local checks
above. A browser may block automatic prompts; the explicit location button
remains usable.

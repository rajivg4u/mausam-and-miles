# V4.4.2.2 — Indian place display names

Apply after V4.4.2.1 on feature/v4.4-performance. This patch retains the explicit
Search/Enter confirmation and V4.4.2 Mumbai deployment settings.

## Behaviour
Indian places from geocoding sometimes use Latin transliteration marks:
Bāpatla, Kāvali, Guntūr, Tenāli. Their display equivalents are Bapatla,
Kavali, Guntur, Tenali.

A client-side display helper is used by the shared Explore/Journey autocomplete
and both current-location flows. It folds Latin combining marks for cities whose
country is India, without altering other scripts. The provider response is not
changed. The helper does not mutate input City objects, and keeps the original
spellings in optional sourceName/sourceState when a display value differs.
Coordinates, country, result ordering, selected location identity and state
metadata remain intact. The normalized labels flow into the dashboard and
journey summaries through the existing City object. Location matching and
routing continue to use the original coordinates. Other countries and native
scripts are left untouched; nearby attraction/contribution names are not changed.

No extra API calls, new dependencies, database migrations, environment variables,
or provider settings are required. This patch does not change the UK scope.

## Install and test
1. Check the feature/v4.4-performance branch. Apply V4.4.2.1 first if required.
2. Extract the patch into the repository root and replace the included files.
3. Run from PowerShell:
   ```powershell
   node --test tests/city-display.test.mjs tests/explore-city-submission.test.mjs
   npm run build
   npm run dev -- --port 3000
   ```
4. Sign in locally and search for Bapatla, Kavali, Guntur and Tenali. Confirm that
   the displayed suggestions, selected text and dashboard show the familiar
   spelling while the coordinates and map locations are unchanged.
5. In Journey Planner, confirm start/destination and any selected stops use
   the same spelling. Confirm current location, where permission is granted,
   resolves normally. Type/correct a query and confirm the dashboard only changes
   after explicit Search or Enter. Existing attraction discovery progress should
   continue normally.
6. Verify the latest Preview once the local tests are accepted.

## Verification
56/56 offline JavaScript tests passed, including the three new display-name tests
and six existing explicit-submission tests updated for display names. Targeted
ESLint checks and production build succeeded in the available Next.js 15.5.31
environment; the user's lockfile (15.5.29) is unchanged. Live geocoding,
GPS permission and visible browser behaviour need localhost/Preview testing.

Rollback by reverting the display-name patch commit. No database rollback needed.

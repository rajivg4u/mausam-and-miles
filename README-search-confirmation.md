# V4.4.2.1 — Explicit Explore search confirmation

## Scope and diagnosis
Applies to feature/v4.4-performance after V4.4.2 (commit 2281873).
The V4.4.1.2 source shows that clicking an autocomplete suggestion immediately
calls the active-city setter. The debounce itself fetches suggestions only; no
automatic city submission on a timer was found in that source. This patch
separates editing, selection and explicit submission so neither an incomplete
query nor a clicked suggestion can immediately change the active dashboard.

- Typing, pausing and correcting the text update only autocomplete. Previous
  weather, nearby places and map stay on the currently committed location.
- Choosing a result fills the input with its name, state and country; the exact
  coordinates are retained privately in component state. A status message
  prompts the user to press Search. Editing invalidates that selection.
- Only Search or Enter in the input commits the new searched location. If a
  suggestion has been selected, it commits those exact coordinates without a
  new geocode request. Otherwise it reuses the cached/in-flight results or
  starts a geocode immediately. A unique exact name (accent-insensitive), or a
  sole provider result (including aliases such as Bangalore/Bengaluru), is
  accepted on this explicit action. Ambiguous results require selection and
  another explicit Search/Enter; empty or failed results show feedback.
- Repeated Search/Enter while the same request is in flight shares the request
  and commits at most once. Edit, selection, Escape, logout, mode change and
  reset invalidate earlier submit intent. Aborted/outdated results do not commit.
- The existing 500 ms debounce, bounded city cache, authentication, rate
  limiting, discovery polling, journey workflow and GPS button are preserved.
  Existing background discovery polling for the current city may continue while
  typing; the important distinction is that no new city's weather or
  attractions request is initiated until explicit search confirmation.
- No SQL, dependency, environment or infrastructure changes. The archive
  deliberately excludes vercel.json so the V4.4.2 Mumbai configuration remains.

## Install and test on Windows (PowerShell)
1. Check `git branch --show-current` and `git status --short`. Use
   feature/v4.4-performance, with V4.4.2 in its history and no unrelated edits.
2. Extract the ZIP into your repository root and replace the included files.
3. Run:
   ```powershell
   node --test tests/explore-city-submission.test.mjs
   node --test tests/*.test.mjs
   npm run build
   npm run dev -- --port 3000
   ```
   If the PowerShell wildcard is not expanded by your Node version, use
   `node --test (Get-ChildItem tests -Filter '*.test.mjs' | ForEach-Object FullName)`.
4. Sign in to localhost, open Chrome DevTools > Network > Fetch/XHR.
   - Type a misspelling such as "bapatal", pause, and correct it to "bapatla".
     The suggestions may change, but no weather/places request for the mistyped
     city should occur, and the map and dashboard should stay on the old city.
   - Click the Bapatla suggestion. Check the chosen name appears in the input
     and the "Press Search" prompt appears; no weather/places request for
     Bapatla yet.
   - Click Search. Weather/places/map should update to Bapatla; the selected city
     coordinates must match those of the chosen suggestion. No duplicate
     geocoding request is needed for the selection.
   - Search Bangalore by pressing Enter with the autocomplete still in flight;
     only the explicitly confirmed city should load. Check same-name choices,
     no results, Escape, and repeated Search while geocode is pending.
   - Choose a suggestion then edit its name before confirming; it must never
     use the old selected coordinates. Confirm logout and journey fields retain
     their existing behaviour.
5. After localhost validation, commit only the six files listed in the ZIP,
   push the feature branch, and repeat the smoke check in Vercel Preview.
   Keep production untouched until the result has been accepted.

## Offline verification
53/53 JavaScript tests passed, including 6 targeted regression tests with
deterministic React hook scheduling and mocked geocode requests. Targeted
ESLint and production build passed with the installed Next.js 15.5.31; your
locked version is 15.5.29 and is unchanged by this patch. The attempted
headless Chromium browser smoke test could not run because the Chromium
executable was unavailable in the test environment. The localhost interactive
test above is therefore required before deployment.

## Rollback
Revert the V4.4.2.1 commit if required. No database rollback is needed.

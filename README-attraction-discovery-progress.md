# V4.3.4.3.2.2.9.1 — Attraction discovery progress indicator

Apply on top of the existing V4.3.4.3.2.2.9 rate-limiting patch. This is a
presentation-only update. No Supabase migration, worker, cron, API limit,
new package, or environment-variable changes are required.

The indicator distinguishes:
- Initial cache request: "Checking nearby attractions…"
- Pending discovery: animated, indeterminate teal progress strip and
  friendly message. The API only reports a pending queue, so the UI
  does not invent a percentage, stage count, or completion countdown.
- Partial results: the total number of places found is shown while the
  existing list/map continue to render and update.
- Completed discovery: the indicator disappears.
- Delayed discovery / automatic checks stopped: an honest message and
  "Check for updates" button (uses the existing refresh callback).

Automatic polling remains at about 30 seconds with the existing bounded
retry count. No additional automatic requests are generated. The optional
button performs the same user-initiated refresh as the existing Refresh
control. Animation respects reduced-motion preferences. Status text is
announced politely and the progress bar has no fabricated aria-valuenow.

## Install and test

1. Extract into the repository root, preserving relative paths.
2. In PowerShell, stop any running development server and run:
   ```
   npm run build
   node --test tests/attraction-discovery-status.test.mjs
   npm run dev -- --port 3000
   ```
3. Open the existing app, log in, choose one previously unexplored city.
   Confirm the progress bar, partial-result count and automatic
   disappearance when complete. Previously cached cities should show
   their results with no persistent progress bar.
4. If discovery pauses, confirm the "Check for updates" button is visible.
   Do not repeatedly refresh to force a delay; existing limits still apply.
5. Check narrow/mobile width and reduced-motion preference if available.

Local validation: five static React component tests and TypeScript check
passed against the reconstructed project. No live browser or production
Supabase calls were made. Complete the Windows production build and visual
test before committing. Discovery acceleration remains a separate future
enhancement.

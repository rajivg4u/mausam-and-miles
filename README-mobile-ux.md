# V4.4.6 — User experience refinement

Apply this incremental patch over V4.4.5.2 (commit 3fcc6e6). It contains
complete replacement files at their existing project-relative paths plus
one new component, the new/updated regression tests and this README.

## Approved scope

| ID | Change | Applies to |
| --- | --- | --- |
| UX-01 | Estimated average driving speed | Desktop and mobile |
| UX-02 | Compact journey summary | Desktop and mobile |
| UX-03 | Route map before itinerary | Mobile/tablet (900px or narrower) |
| UX-04 | Revised journey results sequence | Mobile/tablet |
| UX-05 | Compact action icons, accessible names, 44px targets | Both stop editors |
| UX-06 | Add stop below the last stop | Both stop editors |
| UX-07 | Collapsible completed stops | Both stop editors |
| UX-08 | Auto-scroll and focus newly added stop | Both stop editors |
| UX-09 | Natural page scroll rather than nested itinerary scrollbar | Mobile/tablet |
| UX-10 | Expandable smart forecast checkpoint diagnostics | Mobile/tablet |

### Journey results

Mobile order: Journey details (collapsed after a successful plan), compact
journey summary, Outbound/Return/Full Journey selector where applicable,
Smart stop recommendations, weather controls and status, route map and
legends, then itinerary. Desktop retains the side-by-side itinerary (left)
and map (right), with legends beneath. The summary uses a 2-by-2 metric
grid on mobile/tablet and one compact row on larger screens.

Estimated average driving speed = selected route distance divided by
selected route driving hours, rounded to the nearest km/h. For the full
journey, both distances and both driving times are summed before division.
It excludes planned stops, overnight stays and destination dwell time.
It is not a recommended speed or a live traffic estimate. Example:
1273 km / 16h 19m = approximately 78 km/h. Total duration is based on the
original schedule (including planned stops, and destination stay in Full
Journey). Suggested additional breaks remain in the existing itinerary
and Smart stop recommendations.

Weather availability, freshness, warnings, refresh, checkbox, all
checkpoints and route weather legends are retained. The technical
baseline/adaptive checkpoint count can be expanded under Forecast details
on mobile and remains visible on desktop.

### Stop editing

Outbound and return use the same editor with independent stop IDs.
Use the up/down arrows to reorder, trash icon to remove, and the chevron
to collapse or expand a completed stop. Boundary arrows are disabled.
Each section has its own Add stop button below the last stop, including
when empty. Adding a stop collapses valid existing stops in that
direction, expands the new one, scrolls and focuses its card without
opening the keyboard automatically. Invalid or incomplete stops stay
expanded so required fields can be corrected. Reverse-copy mode
continues to copy independent stops, initially collapsed when complete.
Direct return continues to discard return stops only. The existing
20-stop-per-direction limit remains. Collapsing or expanding a stop alone
neither invalidates the last result nor requests a route.

## Installation (Windows / PowerShell)

Stop the dev server with Ctrl+C. From the project root:

    git status
    git switch main
    git pull --ff-only origin main
    git switch -c feature/v4.4.6-mobile-ux

Extract the ZIP into the project root (the folder containing package.json),
allowing the existing files to be replaced. Do not delete other files.
Then run:

    node --test
    npm run build
    npm run dev

Open the local URL printed by Next.js.

## Acceptance checklist

- On mobile, confirm map and legends precede the itinerary; scroll the
  entire page naturally. Check desktop retains the side-by-side layout.
- Test one-way and round trips; switch between the three round-trip
  views and verify the distance, driving time, dates, average speed
  and duration change appropriately. Check full-trip speed is calculated
  from combined distance and combined driving times.
- Add two or more stops in each direction; confirm the Add button stays
  at the bottom, previous valid stops collapse, and the new stop is
  expanded and scrolled into view. Verify invalid or incomplete stops
  stay open. Reopen and edit a stop, reorder, delete and verify boundary
  arrows are disabled. Check overnight nights and resume time survive
  collapsing, moving, and reopening. Test reverse-copy and direct return.
- Plan and edit a journey; check route/forecast recovery, weather colours,
  refresh and Smart stop recommendations work as before. Expand Forecast
  details on mobile; warnings and freshness must remain visible regardless.
- In the Network panel, expanding/collapsing an unchanged stop or journey
  details and changing the selected journey view must not initiate a new
  route or weather request. Planning and explicit weather refresh retain
  their existing behavior.
- Check touch targets and bottom navigation on a real phone.

## Deployment

No DB migration, environment variables, dependencies, navigation, geocoding,
routing provider, route geometry/cache, schedule, authentication or weather
API changes. Test locally before committing or deploying. The production
deployment has not been changed by this patch.

The automated suite exercises application logic and markup/CSS structure
offline, with no live provider calls. Actual on-device layout, browser
scrolling and live-provider end-to-end behavior require the acceptance
checks above.

# V4.4.5.2 — Collapsible journey details

Apply over V4.4.5.1 navigation simplification on your existing feature branch.
No database migrations, environment-variable changes or package updates.

## Behaviour

- Before calculation, the full journey form is visible.
- Only the latest successful route request automatically collapses its form.
  Validation failures, pending calculations, weather-window advisories and
  provider errors leave the form open.
- The compact Journey details card uses the same visual language as Smart
  stop recommendations. It shows the starting place, destination, one-way or
  round-trip dates and number of explicitly planned stops.
- Select Edit details (or the chevron) to reopen the same mounted form. All
  entered details, including return stops and preferences, remain intact.
  Toggling the card does not call routing or weather APIs or clear the result.
- Editing a field still clears the outdated route and weather, as before.
  The next successful calculation collapses the form again. Replies to
  superseded route requests must not collapse it.
- The collapsed card and journey results replace the tall gradient hero. The
  page scrolls to the compact card, so users can continue into the itinerary.
  Keyboard focus is transferred to the disclosure button; reduced-motion
  preferences are respected.
- Minor scoped contrast correction: the return journey route label is
  dark enough to read inside the white form.
- Weather forecasting, smart stops, route geometry, cache, rate limits,
  navigation, location and authentication logic are unchanged.

## Apply and validate

1. Stop the local development server (Ctrl+C).
2. Extract the patch into the project root after V4.4.5.1, replacing the
   three existing files and adding the test and README.
3. Run `node --test`, `npm run build` and `npm run dev`.
4. Plan a one-way journey and a round trip with return stops. Confirm the
   form collapses only when the route has been calculated and all existing
   results, including weather colours and the itinerary, are still visible.
5. Expand Journey details, confirm all inputs still match the submitted
   journey, and collapse again without editing. In DevTools verify there is
   no new route or weather request solely because of the disclosure toggle.
6. Expand, edit a field and plan again. Confirm the old result is cleared
   until the new route arrives and the form collapses on success.
7. Test a validation or provider error and a beyond-forecast-window advisory.
   Both should remain visible instead of hiding the form.
8. Check the layout on desktop and mobile before committing/pushing.

## Validation in the patch workspace

144 offline regression tests passed, including seven additional tests of
the planner's actual event handlers and disclosure state transitions in a
hook harness, real React-rendered summary markup and CSS/page integration.
Production build, lint and type checking passed using Next.js 15.5.31 and
dummy Supabase configuration in the existing local build environment.
No live data/provider calls, database writes or production deployment.
Browser layout, browser focus/scroll and complete live-provider flows still
require local confirmation.

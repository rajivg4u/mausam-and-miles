# V4.4.6.5.1 — Actual current time + next 12 hourly forecasts

This consolidated patch applies directly over production V4.4.6.4
(commit 2799b44), or over the previous V4.4.6.5 hourly forecast patch.
It replaces the earlier patch; there is no need to apply both.

## Expected experience

- At 08:36 IST, the highlighted Now card shows 8:36 am, current
  temperature, current weather icon and feels-like temperature. The
  12 separate hourly forecast cards run from 9 am to 8 pm.
- At 20:45 IST, Now shows 8:45 pm and the forecasts run from 9 pm
  to 8 am tomorrow. At exactly 9 am, Now shows 9:00 am and the
  first forecast is 10 am (no duplicate 9 am or earlier slot).
- Actual current clock time is destination-local using the provider's
  UTC offset; not the timestamp of the cached current weather reading.
  The Now card uses current conditions from the existing weather
  response (provider cache up to 15 minutes), not the elapsed hour's
  forecast. Future cards show rain probability.
- Discover's visible clock updates at minute boundaries, and when
  brought back into focus. As the hour changes, refresh the weather
  at most once per destination/hour. No extra weather requests every
  minute, hidden-tab polling, or additional provider calls on initial
  load. Until refresh completes, hide expired forecast cards.
- If hourly provider data is missing, display available upcoming slots
  only, without making up forecasts. Keep the Now card visible.
- Preserve the existing 7-day forecast, 15-minute upstream cache,
  rate limits, authentication, colours and horizontal scrolling.
  Journey forecasts, mapping and place search remain unchanged.
  Activity suggestions use the next upcoming forecast.

No new dependencies, API keys or database migrations. Live weather
and mobile/desktop appearance still require acceptance testing.

## Apply and test

1. If not already on the hourly-forecast feature branch, run:
   git switch main
   git pull --ff-only origin main
   git switch -c feature/v4.4.6.5-hourly-forecast
2. Extract this patch into the project root, replacing the files.
3. Run node --test, npm run build, npm run dev.
4. On Discover, check Now against your local clock in India.
   Verify you see twelve following hourly slots when available.
   Check the minute update, overnight rollover and weather refresh
   across the next hourly boundary. Check horizontal scrolling
   on mobile and confirm 7-day forecast and nearby places.
5. Push feature branch for Vercel Preview and merge only after approval.

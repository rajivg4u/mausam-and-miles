# V4.4.6.5.2 — Ranked activity recommendations

Apply over V4.4.6.5.1 (actual current time + next 12 hours).
This is an incremental patch; keep the previous hourly forecast fix.

- Remove the suitability footer on all activity recommendation cards,
  including Highly suitable and Suitable.
- Display the activities in preference order based on the upcoming weather:
  pleasant: outdoor, family, indoor; rainy: indoor, family, outdoor;
  hot: indoor, shaded/indoor family, then outdoor when cooler;
  mixed or uncertain: indoor, flexible family, outdoor after checking the forecast.
- Preserve useful timing and caution advice in the description itself.
- Remove the paragraph's fixed minimum height and unused footer styling
  so the cards can shrink naturally on desktop and mobile.
- Current time, forecasts, journey planner, and nearby-place ranking
  are unchanged. No new API key, database migration, or provider call.
- Run node --test and npm run build, then check Discover locally and
  in Vercel Preview. Confirm the cards are in preference order and no
  footer badges remain, on mobile and desktop.

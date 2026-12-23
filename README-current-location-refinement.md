# V4.4.2.3 — Current location identification refinement

Apply after V4.4.2.2 on feature/v4.4-performance.

## Why
In the Preview screenshot, the map pin appeared near Vidhya Nagar while the
weather heading showed Murtinagar. The previous reverse-geocoding route used
Nominatim zoom 14 and explicitly preferred suburb over neighbourhood. This is
a plausible explanation, not confirmation of which fields the live provider
returned for the user's coordinates.

## Changes
- A single Nominatim reverse request now uses zoom 18 (more detailed address
  resolution) and layer=address (prefer address objects over POIs).
- Locality priority is neighbourhood, quarter, suburb, city district, then
  city/town/village/hamlet/municipality and broader fallback fields.
- Keep a separately identified city or settlement and state as context, without
  repeating identical names. Ignore blank/non-string address fields.
- Never use the provider's returned object coordinates in place of the device
  coordinates. Do not return street, house number, building or POI data.
- The authentication and central rate-limiting checks still take place before
  the provider call. No additional provider requests, dependencies, SQL,
  configuration or API keys are needed.
- Both Explore and Journey Planner already use this endpoint, and the previous
  Indian display-name normalisation remains effective.

Nominatim returns the nearest suitable indexed object, not necessarily a
verified neighbourhood polygon. A detailed result can supply Vidhya Nagar
when present in its neighbourhood/quarter fields, but this is not guaranteed.
If it still returns Murtinagar, the next step is to inspect only the provider's
locality-level fields or compare an alternative provider. Do not hardcode a
neighbourhood or shift the pin just to force a label.

Reference: https://nominatim.org/release-docs/latest/api/Reverse/

## Test on localhost
1. Check the feature/v4.4-performance branch, then extract this ZIP into the
   repository root, replacing the existing route file.
2. Run:
   ```powershell
   node --test tests/reverse-geocode-locality.test.mjs
   npm run build
   npm run dev -- --port 3000
   ```
3. Sign in, enable location permission, and use "Use my current location".
   Avoid repeated attempts in rapid succession because reverse geocoding has a
   shared provider cooldown.
4. Check that the pin is still in the same place. Check the weather heading:
   if the provider returns the expected locality, it should show Vidhya Nagar
   (plus town/state context where available). Inspect Network > Fetch/XHR:
   reverse-geocode should return 200, with one request per action, followed by
   weather and places for the same coordinates. The earlier name normalisation
   and explicit search button behaviour should remain unchanged.
5. Check Journey Planner > Use my current location as well. Test only after
   the existing shared reverse-geocoding cooldown permits another lookup.
6. Share the displayed name or cropped heading only; no need to share exact
   personal coordinates, complete request URLs or home address.

## Verification
62/62 offline JavaScript tests passed (including 6 new reverse-geocode tests).
The Vidhya Nagar/Murtinagar example in those tests uses synthetic address data
and is not evidence of the live provider's response. Targeted lint and build
passed in the installed Next.js 15.5.31 environment; your original lockfile
(15.5.29) is unchanged. Live GPS/lookup validation remains required.

## Rollback
Revert the patch commit or restore the previous route file; no database changes.

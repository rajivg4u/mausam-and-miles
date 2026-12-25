# V4.4.6.1 — Name-first favourite places

Apply this incremental patch **after V4.4.6 mobile UX** on
feature/v4.4.6-mobile-ux. The previous mobile changes remain intact.

## Experience

- Open Smart stop recommendations for a suggested break (outbound or return)
  and select Share your favourite place.
- Enter a place name, for example Nellore Grande, then Search place. This is
  business-name search, not a city search. The estimated break point is used
  only to prioritise search results. The supported search area covers India;
  matches returned outside India are filtered out.
- Select the correct named match from its address and straight-line distance
  from the break. The app stores the match's actual coordinates and the
  provider's address; it never substitutes the break coordinates. No
  latitude, longitude, address input or confirmation checkbox is required.
- When the map provider does not list a place, choose the actual point
  on the map. The initial map centre is not a selected pin. Zoom in, select
  the place and confirm Use this location. The name and actual chosen point
  are saved, with an empty address if the provider has none.
- The break's recommendation category is selected automatically. Save privately
  by default. Rating, cost, facilities, review and visit date are optional in
  a collapsed Add recommendation details section. Community sharing remains
  an explicit choice and pending moderation.
- Saving informs the existing personal nearby suggestions. It does not
  replace a suggested break with a new routing waypoint or automatically
  alter journey timing or forecast calculations.

Provider search is a text/name match, not a guarantee of inventory,
opening hours or route access. If a full name is not found, search a
distinctive part of the name or choose the actual point on the map.
Example names and coordinates in offline tests are simulated, not verified listings.

## Prerequisites (before local or Preview testing)

### 1. Configure existing Geoapify key server-side

Reuse the existing Geoapify API key already configured for the Supabase
nearby/attractions workers. Add it to local .env.local if not already present:

    GEOAPIFY_API_KEY=<your existing Geoapify key>

Do not put the actual key in Git, client-side code, screenshots or chat.
For Vercel Preview, add GEOAPIFY_API_KEY to the project's **Preview**
environment variables (and Production only when deploying the approved
release). No NEXT_PUBLIC_ prefix. Existing NEXT_PUBLIC_SUPABASE_URL and
SUPABASE_SERVICE_ROLE_KEY must also be configured, as for the current app.

The new GET /api/recommendations/search endpoint uses the existing
verified authentication and geocode rate limit, plus the existing atomic
reserve_geoapify_credit RPC from migration 15. Each provider request
reserves one of the shared daily credits (at most two per explicit search,
as described in V4.4.6.2 below), with limit=8. No search requests on typing, opening a form, toggling details,
or map pin selection. Key missing, quota exhausted, malformed responses
or provider errors produce a user-visible message; no guessed results.
Existing workers, queues, schedules and budget limit are unchanged.

Provider references:
- https://apidocs.geoapify.com/how-to/place-discovery/places-by-name-or-brand/
- https://apidocs.geoapify.com/docs/places/
- https://www.geoapify.com/pricing-details/

### 2. Enable optional ratings in Supabase

The old database requires a rating for every recommendation. The new
migration only drops that NOT NULL requirement; the existing 1–5 CHECK
remains and all existing ratings, rows, RLS, permissions and the submit RPC
remain unchanged. No fake rating is assigned.

Before testing an unrated save, review and run ONLY
supabase/migrations/22_optional_recommendation_rating.sql in the appropriate
Supabase SQL editor. If Vercel Preview is attached to your production
database, this additive migration would also apply there; use a test database
first where feasible and take the normal backup/review precautions. The
old production code is compatible with the nullable column. No live
database has been changed by the patch.

Verify:

    select is_nullable
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'place_recommendations'
      and column_name = 'rating';

Expected: YES.

## Apply and test

1. Stop the development server. Confirm git status and the
   feature/v4.4.6-mobile-ux branch.
2. Extract the patch into the existing project root, replacing files by path.
3. Complete the prerequisites and run:

       node --test
       npm run build
       npm run dev

4. Plan a route through Nellore, open a smart meal/rest break and search the
   name of a known restaurant/hotel. Verify the displayed name/address and
   map location independently. Select the match, save without a rating, and
   verify it appears in relevant nearby personal recommendations (within
   the existing 15 km distance limit).
5. Try another query, including typing while a previous search runs; the
   old response must not replace the new search. Try an unlisted name:
   verify the map starts without a selected pin, then select and save the
   actual location. Test failed search and retry.
6. Expand optional details, enter an honest rating, category, cost, review
   or facilities if desired. Verify private default, community pending
   review, duplicate rejection, and independent user accounts.
7. Check outbound and return suggestions, mobile responsiveness, map-first
   results and unchanged routing/weather.
8. Commit and push the existing feature branch for Vercel Preview only.
   Keep main and production unchanged pending review.

The full automated suite uses mocked upstream responses; the SQL migration
was exercised in embedded PostgreSQL (PGlite), including preserving old
ratings, null-rating persistence, constraint checks and RLS isolation.
Live Geoapify inventory, mobile rendering and real Supabase/Vercel
end-to-end tests still need the preview acceptance steps.

## V4.4.6.2 — search coverage refinement

Apply this follow-up over V4.4.6.1. In live testing, the Geoapify Places
name search returned no KFC results while the Geoapify Geocoding name
search returned named KFC amenities. Geocoding is now the primary search;
if it returns no acceptable match, the Places name search is tried once.

Only named amenity results from geocoding and valid matching Places POIs
are offered; city/street/area results are rejected. Matching requires
all meaningful words (generic hotel/restaurant/cafe/resort descriptors may
be omitted), with case-insensitive partial word matching. Results are
sorted by their actual straight-line distance from the break, and the
UI warns if every match is farther than 15 km. No approximate break
coordinate or city-centre coordinate is substituted.

Each attempted provider call reserves one shared Geoapify credit; at most
two calls per explicit search, none while typing. No fallback after an
outage, malformed response, quota denial or cancellation. Reuses existing
key, existing API route, same global budget and existing database schema.
No additional migrations or configuration required.

Retains the approved placeholder (e.g. KFC) and accessible input label
without a visible redundant label. Hotel Nellore Grand was not identified
by either of the live tests: the geocoder returned other Nellore
locations, including city matches. These are deliberately excluded.
Continue to offer the explicit map-pin fallback for unmapped places;
do not claim that an unlisted establishment has been found.

## V4.4.6.3 — local, route-aware favourite-place search

Apply this follow-up over V4.4.6.2 on feature/v4.4.6-mobile-ux.
This supersedes the countrywide search and far-result warning in previous
versions. The user reported a KFC search returning branches 105–781 km
from the suggested break. Those distant matches are not useful.

- Search only within a 15 km radius of the estimated break (the existing
  nearby-recommendation limit). Both Geoapify endpoints now use a hard
  circle filter, not just proximity ranking.
- Build a short search corridor from the selected outbound or return
  route geometry, extending up to 15 km in either travel direction.
  Clip at the leg's origin and destination. Accept only named places
  within 3 km straight-line distance of this approximate corridor and
  within 15 km straight-line distance of the break.
- A bounded, sampled section of the route (not the entire trip) is sent
  to the existing server search endpoint. The server validates the
  context and filters provider responses; the UI independently filters
  results. Results still show actual POI coordinates, with approximate
  before/after-break distance and straight-line distance from the route.
  No additional routing or map-provider lookup is required.
- If the geocoder returns no eligible match, the Places endpoint is
  consulted once using the same local limits. No nationwide fallback.
  Missing/invalid route context does not consume provider credits.
- If neither source finds a local match, show an honest empty state,
  offer a different name or manual pin. The map highlights the local
  route section and rejects out-of-area pins. The form also prevents
  an out-of-area selection from being saved.
- The original personal/community nearby suggestion logic and the
  standalone Discover search are unchanged. Saving still does not
  reroute the trip. The corridor and distances use the existing route
  geometry sampled at ~500 m; they are approximate, not a guarantee
  of road access, actual driving detour or establishment availability.

No new dependencies, keys, database changes or budget changes. Up to two
existing budgeted Geoapify requests per explicit search. The existing
rate limits, credentials, auth, cancellation and name validation remain.

Official filter syntax:
https://apidocs.geoapify.com/docs/geocoding/forward-geocoding/
https://apidocs.geoapify.com/docs/places/places/

Test locally and in Vercel Preview only:
1. Open a suggested break near Nellore, search KFC. Distant branches
   in Tirupati, Guntur, Bengaluru, Madurai and beyond must not appear.
2. Search a known establishment on the nearby route, before or after
   the break. Check its address/location; results display an approximate
   route distance, not a drive-time detour.
3. Try an unlisted name. A pin near the highlighted route can be chosen;
   a distant or off-route pin cannot be selected.
4. Repeat for return, before-departure, and near-destination stops.
5. Run node --test, npm run build, npm run dev. Check mobile Preview.
   Live inventory coverage remains dependent on Geoapify.

## V4.4.6.4 — extend route-aware named-place search to 20 km

This cumulative patch can be applied over V4.4.6.2 or V4.4.6.3. The favourite-place name search now checks up to
20 km before and 20 km after the suggested break (up to a 40 km local
route section) and enforces a 20 km straight-line radius. The 3 km
straight-line buffer around the route remains unchanged. Both provider
filters, result checks, the manual map pin and result messages use the
same shared constant. The route-window input size limit scales with the
range, allowing the longer sampled route without weakening validation.

The existing automatic nearby recommendations still use their original
15 km radius; this patch extends only the explicit favourite-place search.
A favourite saved 15–20 km away may not appear in those automatic
results for the original break. No change to the wider discovery feature,
rating migration, authentication, API quota, or production deployment.

Test a named place within 15–20 km before and after the break; distant
and off-route places should still be excluded. If no local result exists,
the map fallback remains available.

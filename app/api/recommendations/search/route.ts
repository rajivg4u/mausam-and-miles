import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { requireApiUser } from "@/lib/supabase/require-user";
import { createServerTiming } from "@/lib/server-timing";
import { distanceFromBreak, indiaSearchPoint, isNamedPlace, placeName, readRouteSearchWindow, routePlaceMatch, STOP_SEARCH_KM, type NamedPlace, type RouteSearchWindow } from "@/lib/named-place";

export const runtime = "nodejs";
export const maxDuration = 30;
const reply = (body: object, status = 200) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

const categories = [
  "catering", "accommodation", "tourism", "leisure", "commercial",
  "service.vehicle.fuel", "service.vehicle.charging_station", "parking",
  "entertainment", "heritage", "religion"
].join(",");
type ProviderProperties = {
  name?: unknown; formatted?: unknown; place_id?: unknown;
  country_code?: unknown; country?: unknown; lat?: unknown; lon?: unknown;
  result_type?: unknown;
};
type ProviderFeature = {
  properties?: ProviderProperties;
  geometry?: { type?: unknown; coordinates?: unknown };
};
const nameWords = (value: string) =>
  value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const genericWords = new Set(["hotel", "restaurant", "resort", "cafe"]);

// Allow optional establishment-type words and a partial final name, but
// never accept a city or a single matching word for a multi-word business.
function matchesName(query: string, name: string) {
  const words = nameWords(query), candidate = nameWords(name);
  const distinctive = words.filter(w => !genericWords.has(w));
  const required = distinctive.length ? distinctive : words;
  return required.length > 0 && required.every(w => candidate.some(c =>
    w === c || (w.length >= 4 && c.startsWith(w))
  ));
}

function normalizePlaces(rows: unknown[], query: string, geocoding: boolean, window: RouteSearchWindow): NamedPlace[] {
  const matches = new Map<string, NamedPlace>();
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const p = geocoding ? row as ProviderProperties : (row as ProviderFeature).properties;
    const geometry = geocoding ? undefined : (row as ProviderFeature).geometry;
    if (!p || typeof p.name !== "string" || typeof p.place_id !== "string") continue;
    // A forward-geocoder may suggest towns, streets or administrative
    // areas when it cannot find a business. Those are not valid favourites.
    if (geocoding && p.result_type !== "amenity") continue;
    if (!matchesName(query, p.name)) continue;
    if (typeof p.country_code === "string"
      ? p.country_code.toLowerCase() !== "in" : p.country !== "India") continue;
    const coordinates = geometry?.type === "Point" && Array.isArray(geometry.coordinates)
      ? geometry.coordinates : [p.lon, p.lat];
    const place = {
      id: p.place_id,
      name: placeName(p.name),
      address: typeof p.formatted === "string" ? p.formatted.trim().slice(0, 500) : "",
      latitude: coordinates[1],
      longitude: coordinates[0],
      source: "Geoapify" as const
    };
    if (!isNamedPlace(place) || matches.has(place.id) || !routePlaceMatch(window, [place.latitude,place.longitude])) continue;
    matches.set(place.id, place);

  }
  return [...matches.values()];
}

class SearchError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

export async function GET(request: NextRequest) {
  const timing = createServerTiming();
  const denied = await requireApiUser("geocode", timing);
  if (denied) return denied;
  const params = request.nextUrl.searchParams;
  const query = placeName(params.get("q") ?? "");
  const lat = Number(params.get("lat")), lon = Number(params.get("lon"));
  if (query.length < 2 || query.length > 160 || !nameWords(query).length) {
    return timing.finish(reply({ error: "Enter a place name between 2 and 160 characters." }, 400));
  }
  const window = params.get("lat")?.trim() && params.get("lon")?.trim() && indiaSearchPoint(lat,lon)
    ? readRouteSearchWindow([lat,lon], params.get("route")) : null;
  if (!window) return timing.finish(reply({ error: "The break location is unavailable. Plan your journey again." }, 400));
  const key = process.env.GEOAPIFY_API_KEY, secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const dbUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!key || !secret || !dbUrl) {
    return timing.finish(reply({ error: "Place search is temporarily unavailable. You can choose the location on the map instead." }, 503));
  }
  try {
    const db = createClient(dbUrl, secret, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(4000) }) }
    });
    const bias = { bias: `proximity:${lon},${lat}` };
    const circle = `circle:${lon},${lat},${STOP_SEARCH_KM * 1000}`;
    const searchWindow = window;
    async function search(geocoding: boolean) {
      if (request.signal?.aborted) throw new SearchError("Search cancelled.", 499);
      // Reserve separately for each provider request, including a fallback.
      const { data: allowed, error } = await db.rpc("reserve_geoapify_credit");
      if (error || allowed !== true) throw new SearchError(
        error ? "Place search is temporarily unavailable." : "The daily place-search limit has been reached. Please try again later or choose the location on the map.",
        error ? 503 : 429
      );
      if (request.signal?.aborted) throw new SearchError("Search cancelled.", 499);
      const url = new URL(geocoding ? "https://api.geoapify.com/v1/geocode/search" : "https://api.geoapify.com/v2/places");
      url.search = new URLSearchParams(geocoding ? {
        apiKey: key!, name: query, filter: `${circle}|countrycode:in`, format: "json",
        limit: "8", lang: "en", ...bias
      } : {
        apiKey: key!, name: query, categories, filter: circle,
        limit: "8", lang: "en", ...bias
      }).toString();
      const timeout = AbortSignal.timeout(8000);
      const response = await fetch(url, { cache: "no-store",
        signal: request.signal ? AbortSignal.any([request.signal, timeout]) : timeout });
      if (response.status === 429) throw new SearchError("Place search is busy. Try again later or choose the location on the map.", 429);
      if (!response.ok) throw new Error("Provider search failed");
      const data: unknown = await response.json();
      if (!data || typeof data !== "object") throw new Error("Invalid provider response");
      const list = (data as { results?: unknown; features?: unknown })[geocoding ? "results" : "features"];
      if (!Array.isArray(list)) throw new Error("Invalid provider response");
      return normalizePlaces(list, query, geocoding, searchWindow);
    }
    // The user's live test found KFC in geocoding but not Places. Search
    // Geocoding first; consult Places only if no acceptable business matched.
    // Do not retry provider failures, quota errors or cancelled requests.
    const places = await timing.measure("discovery", async () => {
      const primary = await search(true);
      return primary.length ? primary : search(false);
    });
    places.sort((a,b) => distanceFromBreak([lat,lon],a)! - distanceFromBreak([lat,lon],b)!);
    return timing.finish(reply({ places: places.slice(0,8) }));
  } catch (error) {
    // Do not log the request URL; it contains the provider credential.
    if (error instanceof SearchError) return timing.finish(reply({ error: error.message }, error.status));
    return timing.finish(reply({ error: "Unable to search for places right now. Try again or choose the location on the map." }, 503));
  }
}

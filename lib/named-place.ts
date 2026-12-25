// Shared, non-secret contract for a selected point of interest.
export type NamedPlace = {
  id: string;
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  source: "Geoapify" | "Map pin";
};

export function placeName(value: string) {
  return value.trim().replace(/\s+/g, " ");
}

export function indiaSearchPoint(lat: unknown, lon: unknown): boolean {
  // Coarse coverage limits, not a political boundary check.
  return typeof lat === "number" && typeof lon === "number" &&
    Number.isFinite(lat) && Number.isFinite(lon) &&
    lat >= 6 && lat <= 38 && lon >= 68 && lon <= 98;
}

export function isNamedPlace(value: unknown): value is NamedPlace {
  if (!value || typeof value !== "object") return false;
  const p = value as NamedPlace;
  return typeof p.id === "string" && p.id.length > 0 &&
    typeof p.name === "string" && placeName(p.name).length > 0 && p.name.length <= 160 &&
    typeof p.address === "string" && p.address.length <= 500 &&
    indiaSearchPoint(p.latitude, p.longitude) &&
    (p.source === "Geoapify" || p.source === "Map pin");
}

export function distanceFromBreak(point: [number, number] | undefined, place: NamedPlace) {
  if (!point || !indiaSearchPoint(...point)) return null;
  const rad = Math.PI / 180;
  const [lat, lon] = point;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(
    Math.sin((place.latitude - lat) * rad / 2) ** 2 +
    Math.cos(lat * rad) * Math.cos(place.latitude * rad) *
    Math.sin((place.longitude - lon) * rad / 2) ** 2
  )));
}

// Limit the named-place search to a local section of the chosen journey,
// not the whole route or country. Independent of automatic nearby suggestions.
export const STOP_SEARCH_KM = 20;
export const ROUTE_BUFFER_KM = 3;
const SAMPLE_KM = 0.5;
const MAX_WINDOW_POINTS = Math.ceil(2 * STOP_SEARCH_KM / SAMPLE_KM) + 3;
const MAX_WINDOW_JSON_LENGTH = MAX_WINDOW_POINTS * 48;
export type RouteSearchWindow = {
  centre: [number, number];
  // [signed approximate km along the route from the break, latitude, longitude]
  points: [number, number, number][];
};

function kmBetween(a: [number, number], b: [number, number]) {
  const rad = Math.PI / 180;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(
    Math.sin((b[0] - a[0]) * rad / 2) ** 2 +
    Math.cos(a[0] * rad) * Math.cos(b[0] * rad) *
    Math.sin((b[1] - a[1]) * rad / 2) ** 2
  )));
}

export function routeSearchWindow(route: Pick<import("./journey-types").JourneyRoute, "geometry" | "distanceKm">, breakKm: number): RouteSearchWindow | null {
  const geometry = route.geometry;
  if (!geometry.length || !geometry.every(p => indiaSearchPoint(...p)) ||
      !Number.isFinite(route.distanceKm) || route.distanceKm <= 0 ||
      !Number.isFinite(breakKm) || breakKm < 0 || breakKm > route.distanceKm + 0.001) return null;
  const cumulative = [0];
  for (let i = 1; i < geometry.length; i++) cumulative.push(cumulative[i - 1] + kmBetween(geometry[i - 1], geometry[i]));
  const total = cumulative[cumulative.length - 1];
  if (total <= 0) return null;
  // Locate the break using the same ratio as the journey event marker.
  const centreAt = total * Math.min(1, breakKm / route.distanceKm);
  const from = Math.max(0, centreAt - STOP_SEARCH_KM);
  const to = Math.min(total, centreAt + STOP_SEARCH_KM);
  const offsets = [from - centreAt, 0, to - centreAt];
  for (let i = -STOP_SEARCH_KM + SAMPLE_KM; i < STOP_SEARCH_KM; i += SAMPLE_KM) {
    if (i > from - centreAt && i < to - centreAt) offsets.push(i);
  }
  const ordered = [...new Set(offsets.map(x => Math.round(x * 1000) / 1000))].sort((a,b) => a-b);
  let index = 1;
  const points: RouteSearchWindow["points"] = ordered.map(offset => {
    const target = Math.max(0, Math.min(total, centreAt + offset));
    while (index < geometry.length - 1 && cumulative[index] < target) index++;
    const span = cumulative[index] - cumulative[index - 1];
    const t = span ? (target - cumulative[index - 1]) / span : 0;
    const a = geometry[index - 1], b = geometry[index];
    return [offset, Number((a[0] + (b[0] - a[0]) * t).toFixed(5)), Number((a[1] + (b[1] - a[1]) * t).toFixed(5))];
  });
  const middle = points.find(p => p[0] === 0);
  if (!middle) return null;
  return { centre: [middle[1], middle[2]], points };
}

// Untrusted client input: strictly bounded size, contiguous samples, valid
// coordinates, required centre, ordered offsets. No route, no global search.
export function readRouteSearchWindow(centre: [number, number], raw: string | null): RouteSearchWindow | null {
  if (!indiaSearchPoint(...centre) || !raw || raw.length > MAX_WINDOW_JSON_LENGTH) return null;
  let points: unknown;
  try { points = JSON.parse(raw); } catch { return null; }
  if (!Array.isArray(points) || points.length < 1 || points.length > MAX_WINDOW_POINTS) return null;
  let previous: [number, number, number] | undefined, foundCentre = false;
  for (const p of points) {
    if (!Array.isArray(p) || p.length !== 3 || typeof p[0] !== "number" ||
        !Number.isFinite(p[0]) || Math.abs(p[0]) > STOP_SEARCH_KM ||
        !indiaSearchPoint(p[1], p[2])) return null;
    const current = p as [number, number, number];
    if (previous && (current[0] <= previous[0] || current[0] - previous[0] > SAMPLE_KM + 0.002 ||
        kmBetween([previous[1],previous[2]], [current[1],current[2]]) > SAMPLE_KM + 0.02)) return null;
    if (kmBetween(centre, [current[1],current[2]]) > STOP_SEARCH_KM + 0.02) return null;
    if (current[0] === 0 && kmBetween(centre, [current[1],current[2]]) <= 0.02) foundCentre = true;
    previous = current;
  }
  return foundCentre ? { centre, points: points as RouteSearchWindow["points"] } : null;
}

// Local point-to-polyline distance within the bounded route window;
// not an actual drive-time/detour calculation. Also enforce the radial limit.
export function routePlaceMatch(window: RouteSearchWindow | null | undefined, point: [number, number]) {
  if (!window || !indiaSearchPoint(...point) || kmBetween(window.centre, point) > STOP_SEARCH_KM) return null;
  const scale = Math.cos(point[0] * Math.PI / 180);
  function xy(p: [number, number, number]) {
    return [(p[2] - point[1]) * 111.195 * scale, (p[1] - point[0]) * 111.195] as const;
  }
  let distance = Infinity, offset = 0;
  const pts = window.points;
  if (pts.length === 1) {
    distance = kmBetween(point, [pts[0][1], pts[0][2]]);
  }
  for (let i = 1; i < pts.length; i++) {
    const a = xy(pts[i - 1]), b = xy(pts[i]), dx = b[0] - a[0], dy = b[1] - a[1];
    const span = dx * dx + dy * dy;
    const t = span ? Math.max(0, Math.min(1, -(a[0] * dx + a[1] * dy) / span)) : 0;
    const d = Math.hypot(a[0] + t * dx, a[1] + t * dy);
    const at = pts[i - 1][0] + t * (pts[i][0] - pts[i - 1][0]);
    if (d < distance || (d === distance && Math.abs(at) < Math.abs(offset))) { distance = d; offset = at; }
  }
  return distance <= ROUTE_BUFFER_KM ? { offsetKm: offset, routeDistanceKm: distance } : null;
}

export function routePlaceLabel(window: RouteSearchWindow | null | undefined, place: NamedPlace) {
  const match = routePlaceMatch(window,[place.latitude,place.longitude]);
  if (!match) return "";
  const offset = Math.abs(match.offsetKm);
  return (offset < 0.1 ? "At the estimated break" :
    `Approx. ${offset.toFixed(1)} km ${match.offsetKm < 0 ? "before" : "after"} break along route`) +
    ` · ${match.routeDistanceKm.toFixed(1)} km from route (straight line)`;
}

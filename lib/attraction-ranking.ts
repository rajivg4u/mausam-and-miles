// Deterministic client-side ranking of the cached, displayable attractions.
// Scores are editorial heuristics, never ratings, popularity or verified facts.
import type { Place, WeatherData } from "./types";

export type AttractionSort = "recommended" | "nearest";
type Context = {
  preferences?: readonly string[];
  weather?: WeatherData | null;
};
type Signal = { score: number; reason: string | null };

const categoryPriority: Record<string, number> = {
  historic: 84, museum: 80, viewpoint: 73, beach: 72, nature: 71,
  temple: 70, religious: 67, zoo: 65, theme_park: 64,
  monument: 62, landmark: 61, attraction: 44, park: 34, sports: 30
};
const genericNames = /^(?:park|garden|temple|church|mosque|museum|viewpoint|view tower|bird sanctuary|statue|monument|memorial|attraction|gate building|entrance|exit|unknown|unnamed)(?:[\s.!-]*)$/iu;
const apparentCivicSite = /\b(?:court|government office|police station|hospital|school|college|railway station|bus stop)\b/iu;
const parkName = /\b(?:park|garden|reserve|sanctuary|lake|forest|zoo|arboretum)\b/iu;
const naturePark = /\b(?:national park|botanical garden|nature reserve|wildlife sanctuary|bird sanctuary|lake|forest)\b/iu;
const heritageName = /\b(?:palace|fort|archaeological|heritage|historic|mahal|haveli)\b/iu;

function kindOf(p: Place): string {
  return p.category.trim().toLowerCase().replace(/[ -]+/g, "_");
}

export function qualityReview(p: Place): boolean {
  const name = p.name.trim();
  const kind = kindOf(p);
  // Language/script is NOT a proxy for quality. Retain all names;
  // only flag specific generic names or a category/name inconsistency.
  if (!name || genericNames.test(name)) return true;
  return kind === "park" && apparentCivicSite.test(name) && !parkName.test(name);
}

function preferenceMatch(kind: string, name: string, preferences: readonly string[]): boolean {
  const matches: Record<string, boolean> = {
    HILLS: ["viewpoint", "nature"].includes(kind) && /\b(?:hill|hills|mountain|peak|ridge|valley|viewpoint)\b/iu.test(name),
    BEACHES: kind === "beach",
    CITIES: ["historic", "museum", "monument", "landmark", "attraction"].includes(kind),
    COUNTRYSIDE: kind === "nature" || (kind === "park" && naturePark.test(name)),
    NATURE: ["nature", "viewpoint"].includes(kind) || (kind === "park" && naturePark.test(name)),
    WILDLIFE: kind === "zoo" || (["nature", "park", "attraction"].includes(kind) && /\b(?:wildlife|bird sanctuary|safari)\b/iu.test(name)),
    HERITAGE: ["historic", "museum", "monument", "temple", "religious"].includes(kind),
    ADVENTURE: ["nature", "viewpoint", "theme_park"].includes(kind),
    SPIRITUAL: ["temple", "religious"].includes(kind)
    // FOOD belongs to the separate meal/restaurant engine.
  };
  return preferences.some(p => matches[p] === true);
}

function weatherSignal(kind: string, weather?: WeatherData | null): Signal {
  if (!weather?.current) return { score: 0, reason: null };
  const { code, temperature } = weather.current;
  // Use current city conditions only (not the first hour in the daily
  // forecast array). No claims about individual opening hours or safety.
  const wet = Number.isFinite(code) &&
    [51,53,55,56,57,61,63,65,66,67,80,81,82,95,96,99].includes(code);
  const hot = Number.isFinite(temperature) && temperature >= 35;
  if (!wet && !hot) return { score: 0, reason: null };
  if (kind === "museum") return { score: 12, reason: "Potential indoor option in current weather" };
  if (["park", "beach", "viewpoint", "nature", "zoo", "theme_park", "sports"].includes(kind)) {
    return { score: wet ? -18 : -10, reason: null };
  }
  // Historic, religious and general sites may have mixed indoor/outdoor areas.
  return { score: 0, reason: null };
}

function safeDistance(p: Place): number {
  return Number.isFinite(p.distance) && p.distance >= 0 ? p.distance : Number.POSITIVE_INFINITY;
}

export function attractionScore(p: Place, context: Context = {}): Signal {
  const kind = kindOf(p);
  const name = p.name.trim();
  const needsReview = qualityReview(p);
  let score = categoryPriority[kind] ?? 25;
  if (kind === "park" && naturePark.test(name)) score += 20;
  if (kind === "historic" && heritageName.test(name)) score += 5;
  const matches = preferenceMatch(kind, name, context.preferences ?? []);
  if (matches) score += 15;
  const weather = weatherSignal(kind, context.weather);
  score += weather.score;
  // Distance is a bounded tie-breaking preference, never the sole criterion.
  score -= Math.min(18, safeDistance(p) * 1.2);
  // Keep borderline records accessible, but ensure they never look like
  // strongly recommended choices purely because they happen to be close.
  if (needsReview) score -= 55;
  const reason = needsReview ? "Check place details" :
    weather.reason ?? (matches ? "Matches your travel interests" : null);
  return { score, reason };
}

function nearestCompare(a: Place, b: Place): number {
  const da = safeDistance(a), db = safeDistance(b);
  if (da !== db) return da < db ? -1 : 1;
  return a.name.localeCompare(b.name) || a.id - b.id;
}

export function rankAttractions(places: readonly Place[], sort: AttractionSort, context: Context = {}): Place[] {
  if (sort === "nearest") return [...places].sort(nearestCompare);
  return places.map(place => ({ place, ...attractionScore(place, context), needsReview: qualityReview(place) }))
    .sort((a,b) => Number(a.needsReview) - Number(b.needsReview) || b.score - a.score || nearestCompare(a.place,b.place))
    .map(item => item.place);
}

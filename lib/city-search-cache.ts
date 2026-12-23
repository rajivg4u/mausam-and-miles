// Public location metadata only; this is an in-browser, bounded, non-persistent cache.
// Protected endpoints still authenticate and enforce their own rate limits.
import type { City } from './types';

export const CITY_SEARCH_DEBOUNCE_MS = 500;
const MAX_ENTRIES = 100;
const SUCCESS_TTL_MS = 10 * 60 * 1000;
const EMPTY_TTL_MS = 60 * 1000;
const cache = new Map<string, { cities: City[]; expires: number }>();

export function citySearchKey(query: string): string {
  return 'IN:' + query.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function readCitySearch(query: string, now = Date.now()): City[] | undefined {
  const key = citySearchKey(query);
  const entry = cache.get(key);
  if (!entry) return undefined;
  if (entry.expires <= now) {
    cache.delete(key);
    return undefined;
  }
  // Refresh recency without extending the original validity period.
  cache.delete(key);
  cache.set(key, entry);
  return entry.cities;
}

export function writeCitySearch(query: string, cities: City[], now = Date.now()) {
  const key = citySearchKey(query);
  cache.delete(key);
  if (cache.size >= MAX_ENTRIES) cache.delete(cache.keys().next().value!);
  cache.set(key, { cities, expires: now + (cities.length ? SUCCESS_TTL_MS : EMPTY_TTL_MS) });
}

export function clearCitySearchCache() {
  cache.clear();
}

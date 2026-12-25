import type { City } from './types';
import { toDisplayCity } from './city-display';

export type LocationStatus = 'idle' | 'locating' | 'manual' | 'ready' | 'denied' | 'timeout' | 'unavailable' | 'unsupported';
export type LocationResult = { city: City; status: 'ready' } | { city: null; status: 'denied' | 'timeout' | 'unavailable' | 'unsupported' };

// getCurrentPosition cannot be cancelled at the browser level. Ignore late
// callbacks and cancel the optional reverse lookup when the user changes intent.
export async function resolveExploreLocation(
  geolocation: Pick<Geolocation, 'getCurrentPosition'> | undefined,
  signal: AbortSignal,
  fetcher: typeof fetch = fetch
): Promise<LocationResult> {
  const aborted = () => new DOMException('Aborted', 'AbortError');
  if (signal.aborted) throw aborted();
  if (!geolocation) return { city: null, status: 'unsupported' };

  const position = await new Promise<{ latitude: number; longitude: number } | LocationResult>((resolve, reject) => {
    const stop = () => { signal.removeEventListener('abort', stop); reject(aborted()); };
    const finish = (result: { latitude: number; longitude: number } | LocationResult) => {
      signal.removeEventListener('abort', stop);
      if (signal.aborted) reject(aborted()); else resolve(result);
    };
    signal.addEventListener('abort', stop, { once: true });
    try {
      geolocation.getCurrentPosition(
        ({ coords }) => {
          const { latitude, longitude } = coords;
          if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
            finish({ city: null, status: 'unavailable' });
          } else finish({ latitude, longitude });
        },
        error => finish({ city: null, status: error.code === 1 ? 'denied' : error.code === 3 ? 'timeout' : 'unavailable' }),
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 }
      );
    } catch {
      finish({ city: null, status: 'unavailable' });
    }
  });
  if (signal.aborted) throw aborted();
  if ('status' in position) return position;

  // Reverse geocoding is just a label; the GPS point, not the provider's
  // returned place centroid, is always used for forecasts and attractions.
  const { latitude, longitude } = position;
  const fallback: City = {
    name: `${latitude.toFixed(4)}, ${longitude.toFixed(4)}`,
    country: 'GPS coordinates', latitude, longitude
  };
  const lookup = new AbortController();
  const stopLookup = () => lookup.abort();
  signal.addEventListener('abort', stopLookup, { once: true });
  // GPS coordinates are usable even if the locality provider is slow.
  const timeout = setTimeout(stopLookup, 8000);
  try {
    const response = await fetcher(`/api/reverse-geocode?lat=${latitude}&lon=${longitude}`, {
      signal: lookup.signal, cache: 'no-store'
    });
    if (!response.ok) throw Error('Reverse geocoding unavailable');
    const raw = await response.json() as City;
    if (typeof raw?.name !== 'string' || !raw.name.trim()) throw Error('Invalid location label');
    const location = toDisplayCity(raw);
    if (signal.aborted) throw aborted();
    return { status: 'ready', city: {
      ...(location.sourceName ? { sourceName: location.sourceName } : {}),
      ...(location.sourceState ? { sourceState: location.sourceState } : {}),
      name: location.state ? `${location.name}, ${location.state}` : location.name,
      country: location.country || 'GPS coordinates', latitude, longitude
    }};
  } catch {
    if (signal.aborted) throw aborted();
    return { city: fallback, status: 'ready' };
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', stopLookup);
  }
}

export function locationMessage(status: LocationStatus, hasCity: boolean): string {
  if (status === 'locating') return 'Allow location access to find places near you, or search for a place instead.';
  if (status === 'denied') return 'Location access was not granted. Search for a city, town or place, or enable location access and try again.';
  if (status === 'timeout') return 'Finding your location took too long. Try again or search for a place.';
  if (status === 'unavailable' || status === 'unsupported') return 'Your current location is unavailable. Search for a city, town or place instead.';
  return hasCity ? '' : 'Use your current location or search for a city, town or place to see weather and nearby attractions.';
}

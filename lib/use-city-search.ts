'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { City } from './types';
import { toDisplayCity } from './city-display';
import { CITY_SEARCH_DEBOUNCE_MS, citySearchKey, readCitySearch, writeCitySearch } from './city-search-cache';

type Result = { key: string; cities: City[]; status: 'loading' | 'done' | 'error' };
export type CitySearchOutcome = { status: 'done'; cities: City[] } | { status: 'error' } | { status: 'cancelled' };
type ActiveSearch = { key: string; controller: AbortController; promise: Promise<CitySearchOutcome> | null };

export function useCitySearch(query: string, enabled: boolean) {
  const term = query.trim().replace(/\s+/g, ' ');
  const key = citySearchKey(term);
  const [result, setResult] = useState<Result | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const active = useRef<ActiveSearch | null>(null);

  const cancel = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    active.current?.controller.abort();
    active.current = null;
  }, []);

  const clear = useCallback(() => {
    cancel();
    setResult(null);
  }, [cancel]);

  const run = useCallback(async (search: string): Promise<CitySearchOutcome> => {
    const searchKey = citySearchKey(search);
    // An explicit Search/Enter click should not produce another pending request.
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    if (active.current?.key === searchKey && active.current.promise) return active.current.promise;
    cancel();
    const cached = readCitySearch(search);
    if (cached !== undefined) {
      setResult({ key: searchKey, cities: cached, status: 'done' });
      return { status: 'done', cities: cached };
    }
    const task: ActiveSearch = { key: searchKey, controller: new AbortController(), promise: null };
    active.current = task;
    setResult({ key: searchKey, cities: [], status: 'loading' });
    task.promise = (async (): Promise<CitySearchOutcome> => {
      try {
        const response = await fetch('/api/geocode?q=' + encodeURIComponent(search), {
          signal: task.controller.signal,
          cache: 'no-store',
        });
        if (!response.ok) throw new Error('City search unavailable');
        const sourceCities: City[] = await response.json();
        if (!Array.isArray(sourceCities)) throw new Error('Invalid response');
        const cities = sourceCities.map(toDisplayCity);
        if (active.current !== task || task.controller.signal.aborted) return { status: 'cancelled' };
        writeCitySearch(search, cities);
        setResult({ key: searchKey, cities, status: 'done' });
        return { status: 'done', cities };
      } catch {
        if (active.current !== task || task.controller.signal.aborted) return { status: 'cancelled' };
        setResult({ key: searchKey, cities: [], status: 'error' });
        return { status: 'error' };
      } finally {
        if (active.current === task) active.current = null;
      }
    })();
    return task.promise;
  }, [cancel]);

  useEffect(() => {
    if (!enabled || term.length < 2) {
      clear();
      return;
    }
    const cached = readCitySearch(term);
    if (cached !== undefined) {
      setResult({ key, cities: cached, status: 'done' });
    } else {
      setResult(null);
      timer.current = setTimeout(() => void run(term), CITY_SEARCH_DEBOUNCE_MS);
    }
    return cancel;
  }, [term, key, enabled, run, cancel, clear]);

  const searchNow = useCallback((): Promise<CitySearchOutcome> => {
    if (enabled && term.length >= 2) return run(term);
    return Promise.resolve({ status: 'cancelled' });
  }, [enabled, term, run]);
  const current = enabled && result?.key === key ? result : null;
  return {
    results: current?.cities ?? [],
    status: current?.status ?? 'idle',
    searchNow,
    clear,
  };
}

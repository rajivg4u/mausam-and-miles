'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { City } from './types';
import { CITY_SEARCH_DEBOUNCE_MS, citySearchKey, readCitySearch, writeCitySearch } from './city-search-cache';

type Result = { key: string; cities: City[]; status: 'loading' | 'done' | 'error' };

export function useCitySearch(query: string, enabled: boolean) {
  const term = query.trim().replace(/\s+/g, ' ');
  const key = citySearchKey(term);
  const [result, setResult] = useState<Result | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const active = useRef<{ key: string; controller: AbortController } | null>(null);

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

  const run = useCallback(async (search: string) => {
    const searchKey = citySearchKey(search);
    // An explicit Search/Enter click should not produce another pending request.
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    if (active.current?.key === searchKey) return;
    cancel();
    const cached = readCitySearch(search);
    if (cached !== undefined) {
      setResult({ key: searchKey, cities: cached, status: 'done' });
      return;
    }
    const task = { key: searchKey, controller: new AbortController() };
    active.current = task;
    setResult({ key: searchKey, cities: [], status: 'loading' });
    try {
      const response = await fetch('/api/geocode?q=' + encodeURIComponent(search), {
        signal: task.controller.signal,
        cache: 'no-store',
      });
      if (!response.ok) throw new Error('City search unavailable');
      const cities: City[] = await response.json();
      if (!Array.isArray(cities)) throw new Error('Invalid response');
      if (active.current !== task || task.controller.signal.aborted) return;
      writeCitySearch(search, cities);
      setResult({ key: searchKey, cities, status: 'done' });
    } catch {
      if (active.current === task && !task.controller.signal.aborted) {
        setResult({ key: searchKey, cities: [], status: 'error' });
      }
    } finally {
      if (active.current === task) active.current = null;
    }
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

  const searchNow = useCallback(() => {
    if (enabled && term.length >= 2) void run(term);
  }, [enabled, term, run]);
  const current = enabled && result?.key === key ? result : null;
  return {
    results: current?.cities ?? [],
    status: current?.status ?? 'idle',
    searchNow,
    clear,
  };
}

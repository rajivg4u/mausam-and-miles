'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { City } from './types';
import { resolveExploreLocation, type LocationStatus } from './explore-location';

type LocationState = { account: string | null; city: City | null; status: LocationStatus };
const EMPTY: LocationState = { account: null, city: null, status: 'idle' };

export function useExploreLocation(accountId: string | null, autoEnabled: boolean) {
  const [location, setLocation] = useState<LocationState>(EMPTY);
  const attempted = useRef<string | null>(null);
  const pending = useRef<{ account: string; controller: AbortController } | null>(null);

  const cancel = useCallback(() => {
    const request = pending.current;
    if (!request) return;
    pending.current = null;
    request.controller.abort();
    setLocation(old => old.account === request.account && old.status === 'locating'
      ? { ...old, status: old.city ? 'ready' : 'manual' } : old);
  }, []);

  const request = useCallback(() => {
    if (!accountId || pending.current?.account === accountId) return;
    cancel();
    attempted.current = accountId;
    const controller = new AbortController();
    pending.current = { account: accountId, controller };
    setLocation(old => ({ account: accountId, city: old.account === accountId ? old.city : null, status: 'locating' }));
    const finish = (city: City | null, status: LocationStatus) => {
      if (controller.signal.aborted || pending.current?.controller !== controller) return;
      pending.current = null;
      setLocation(old => ({
        account: accountId,
        // A failed manual retry never replaces an already selected location.
        city: city ?? (old.account === accountId ? old.city : null), status
      }));
    };
    let geolocation: Geolocation | undefined;
    try { geolocation = typeof navigator !== 'undefined' ? navigator.geolocation : undefined; } catch { /* browser restriction */ }
    void resolveExploreLocation(geolocation, controller.signal)
      .then(result => finish(result.city, result.status))
      .catch(() => finish(null, 'unavailable'));
  }, [accountId, cancel]);

  const preferManual = useCallback(() => {
    if (!accountId) return;
    attempted.current = accountId;
    cancel();
    setLocation(old => {
      if (old.account === accountId && old.city) return old.status === 'ready' ? old : { ...old, status: 'ready' };
      if (old.account === accountId && old.status === 'manual') return old;
      return { account: accountId, city: null, status: 'manual' };
    });
  }, [accountId, cancel]);

  const select = useCallback((city: City) => {
    if (!accountId) return;
    attempted.current = accountId;
    cancel();
    setLocation({ account: accountId, city: { ...city }, status: 'ready' });
  }, [accountId, cancel]);

  useEffect(() => {
    if (!accountId) {
      attempted.current = null;
      cancel();
      setLocation(EMPTY);
      return;
    }
    if (!autoEnabled) return;
    // Schedule after mount so StrictMode's setup/cleanup replay cannot
    // issue duplicate permission prompts. Interaction wins over auto startup.
    const timer = setTimeout(() => {
      if (attempted.current !== accountId) request();
    }, 0);
    return () => {
      clearTimeout(timer);
      cancel();
    };
  }, [accountId, autoEnabled, request, cancel]);

  // Account switches or unmounts also cancel manually initiated resolution.
  useEffect(() => () => {
    if (pending.current?.account === accountId) {
      pending.current.controller.abort();
      pending.current = null;
    }
  }, [accountId]);

  const current = location.account === accountId ? location : EMPTY;
  return { city: current.city, status: current.status, request, preferManual, select };
}

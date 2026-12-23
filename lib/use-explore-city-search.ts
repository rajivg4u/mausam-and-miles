'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { City } from './types';
import { useCitySearch } from './use-city-search';

function normalizeName(name: string) {
  return name.normalize('NFD').replace(/\p{M}/gu, '').trim().replace(/\s+/g, ' ').toLowerCase();
}

// Only used after an explicit Search/Enter. Multiple same-name locations
// require a choice; multiple ambiguous results must not silently replace the city.
export function resolveSubmittedCity(query: string, results: City[]): City | null {
  const matches = results.filter(city => normalizeName(city.name) === normalizeName(query));
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) return null;
  // A single provider result can resolve aliases such as Bangalore → Bengaluru.
  return results.length === 1 ? results[0] : null;
}

export function useExploreCitySearch(enabled: boolean) {
  const [query, setQuery] = useState('');
  const [selection, setSelection] = useState<City | null>(null);
  const [feedback, setFeedback] = useState('');
  const intent = useRef(0);
  const { results, status, searchNow, clear } = useCitySearch(query, enabled && !selection);

  const invalidate = useCallback(() => { intent.current++; }, []);
  const reset = useCallback(() => {
    invalidate();
    clear();
    setQuery('');
    setSelection(null);
    setFeedback('');
  }, [clear, invalidate]);

  // Authentication or mode changes invalidate an unconfirmed submission.
  useEffect(() => {
    if (!enabled) reset();
    return invalidate;
  }, [enabled, reset, invalidate]);

  function edit(value: string) {
    intent.current++;
    setSelection(null);
    setFeedback('');
    setQuery(value);
  }

  function choose(city: City) {
    intent.current++;
    clear();
    setSelection(city);
    setQuery([city.name, city.state, city.country].filter(Boolean).join(', '));
    setFeedback('Press Search to explore this place.');
  }

  function dismiss() {
    intent.current++;
    clear();
    setFeedback(selection ? 'Press Search to explore this place.' : '');
  }

  // Searching is the only path from typed/selected search state to a new
  // active location. Older responses cannot commit after an edit or reset.
  async function submit(onCommit: (city: City) => void) {
    if (!enabled) return;
    const submission = ++intent.current;
    if (selection) {
      onCommit(selection);
      reset();
      return;
    }
    if (query.trim().length < 2) {
      setFeedback('Enter at least two letters to search.');
      return;
    }
    setFeedback('');
    const outcome = await searchNow();
    if (submission !== intent.current || outcome.status === 'cancelled') return;
    if (outcome.status === 'error') {
      setFeedback('Search unavailable. Please try again.');
      return;
    }
    const city = resolveSubmittedCity(query, outcome.cities);
    if (city) {
      onCommit(city);
      reset();
    } else {
      setFeedback(outcome.cities.length
        ? 'Choose a place from the suggestions, then press Search.'
        : 'No matching places. Check the spelling and try again.');
    }
  }

  return { query, results, status, feedback, edit, choose, dismiss, submit, reset };
}

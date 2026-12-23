// Offline regression tests of both real hook modules, with deterministic
// hook state/effect scheduling and mocked geocoding. No live provider calls.
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';

const rawBapatla = { name: 'Bāpatla', state: 'Andhra Pradesh', country: 'India', latitude: 15.9, longitude: 80.46 };
const bapatla = { ...rawBapatla, name: 'Bapatla', sourceName: 'Bāpatla' };
const bengaluru = { name: 'Bengaluru', state: 'Karnataka', country: 'India', latitude: 12.97, longitude: 77.59 };
const otherBapatla = { ...bapatla, latitude: 16.1, longitude: 80.5 };
const sameDeps = (a,b) => a && b && a.length === b.length && a.every((v,i) => Object.is(v,b[i]));

function harness() {
  let cursor = 0, effects = [], enabled = true, view;
  const slots = [], timers = new Map(), requests = [], commits = [];
  let nextTimer = 0;
  const react = {
    useState(initial) {
      const i = cursor++;
      if (!slots[i]) slots[i] = { value: typeof initial === 'function' ? initial() : initial };
      return [slots[i].value, update => {
        slots[i].value = typeof update === 'function' ? update(slots[i].value) : update;
      }];
    },
    useRef(initial) {
      const i = cursor++;
      return slots[i] ??= { current: initial };
    },
    useCallback(fn, deps) {
      const i = cursor++;
      if (!sameDeps(slots[i]?.deps, deps)) slots[i] = { deps, fn };
      return slots[i].fn;
    },
    useEffect(fn, deps) {
      const i = cursor++;
      if (!sameDeps(slots[i]?.deps, deps)) effects.push(() => {
        slots[i]?.cleanup?.();
        slots[i] = { deps, cleanup: fn() };
      });
    },
  };
  const load = (path, imports = {}) => {
    const source = readFileSync(new URL('../' + path, import.meta.url), 'utf8');
    const { outputText } = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } });
    const exports = {};
    new Function('exports', 'require', 'fetch', 'setTimeout', 'clearTimeout', outputText)(
      exports,
      name => {
        if (name === 'react') return react;
        if (Object.hasOwn(imports, name)) return imports[name];
        throw Error('Unexpected import: ' + name);
      },
      (url, init) => new Promise(resolve => requests.push({
        query: new URL(url, 'https://example.invalid').searchParams.get('q'),
        signal: init.signal,
        respond: (cities, status = 200) => resolve(new Response(JSON.stringify(cities), { status })),
      })),
      fn => { const id = ++nextTimer; timers.set(id, fn); return id; },
      id => timers.delete(id),
    );
    return exports;
  };
  const cache = load('lib/city-search-cache.ts');
  const cityHook = load('lib/use-city-search.ts', { './city-search-cache': cache, './city-display': load('lib/city-display.ts') });
  const explore = load('lib/use-explore-city-search.ts', { './use-city-search': cityHook });
  function render() {
    cursor = 0; effects = [];
    view = explore.useExploreCitySearch(enabled);
    for (const run of effects) run();
    return view;
  }
  const flush = async () => { await new Promise(resolve => setImmediate(resolve)); render(); render(); };
  function edit(value) { view.edit(value); render(); }
  function fireDebounce() {
    const callbacks = [...timers.values()]; timers.clear();
    for (const fn of callbacks) fn();
    render();
  }
  render();
  return {
    edit, fireDebounce, flush, requests, commits,
    get view() { return view; },
    submit: () => view.submit(city => commits.push(city)),
    choose: city => { view.choose(city); render(); },
    dismiss: () => { view.dismiss(); render(); },
    disable: () => { enabled = false; render(); render(); },
    reset: () => { view.reset(); render(); },
    resolve: explore.resolveSubmittedCity,
  };
}

test('debounced autocomplete and selecting a suggestion never commit a new place; Search confirms the selected coordinates without another geocode', async () => {
  const h = harness();
  h.edit('bapatla');
  h.fireDebounce();
  assert.equal(h.requests.length, 1);
  h.requests[0].respond([rawBapatla]);
  await h.flush();
  assert.deepEqual(h.view.results, [bapatla]);
  assert.deepEqual(h.commits, []);
  h.choose(bapatla);
  assert.equal(h.view.query, 'Bapatla, Andhra Pradesh, India');
  assert.deepEqual(h.view.results, []);
  assert.deepEqual(h.commits, []);
  await h.submit();
  await h.flush();
  assert.deepEqual(h.commits, [bapatla]);
  assert.equal(h.requests.length, 1);
  assert.equal(h.view.query, '');
});

test('Search before debounce and repeated Search during a request reuse one geocode and commit only once', async () => {
  const h = harness();
  h.edit('bangalore');
  const first = h.submit();
  const second = h.submit();
  h.fireDebounce();
  assert.equal(h.requests.length, 1);
  h.requests[0].respond([bengaluru]);
  await Promise.all([first, second]);
  await h.flush();
  assert.deepEqual(h.commits, [bengaluru]);
});

test('correcting the text invalidates a submitted request even when its provider ignores abort', async () => {
  const h = harness();
  h.edit('bapatl');
  const pending = h.submit();
  h.edit('bapatla');
  assert.equal(h.requests[0].signal.aborted, true);
  h.requests[0].respond([otherBapatla]);
  await pending;
  await h.flush();
  assert.deepEqual(h.commits, []);
  assert.deepEqual(h.view.results, []);
  h.fireDebounce();
  assert.equal(h.requests[1].query, 'bapatla');
  h.requests[1].respond([rawBapatla]);
  await h.flush();
  assert.deepEqual(h.commits, []);
  assert.deepEqual(h.view.results, [bapatla]);
  await h.submit();
  await h.flush();
  assert.deepEqual(h.commits, [bapatla]);
  assert.equal(h.requests.length, 2, 'explicit search reused the autocomplete cache');
});

test('editing a picked city clears its coordinates; multiple same-name results require a fresh selection', async () => {
  const h = harness();
  h.edit('bapatla');
  h.fireDebounce();
  h.requests[0].respond([rawBapatla]);
  await h.flush();
  h.choose(bapatla);
  h.edit('bapatla town');
  const pending = h.submit();
  h.requests[1].respond([bapatla, otherBapatla]);
  await pending;
  await h.flush();
  assert.deepEqual(h.commits, []);
  assert.match(h.view.feedback, /Choose a place/);
  h.choose(otherBapatla);
  assert.deepEqual(h.commits, []);
  await h.submit();
  assert.deepEqual(h.commits, [otherBapatla]);
});

test('a unique exact accent-insensitive name wins; ambiguous exact matches require selection', () => {
  const h = harness();
  assert.equal(h.resolve('bapatla', [rawBapatla, bengaluru]), rawBapatla);
  assert.equal(h.resolve('bapatla', [bapatla, otherBapatla]), null);
  assert.equal(h.resolve('bangalore', [bengaluru]), bengaluru);
  assert.equal(h.resolve('b', [bapatla, bengaluru]), null);
});

test('cancelled, empty or failed search never commits; disabling search invalidates in-flight submission', async () => {
  for (const action of ['dismiss', 'disable', 'reset']) {
    const h = harness();
    h.edit('bapatla');
    const pending = h.submit();
    h[action]();
    h.requests[0].respond([rawBapatla]);
    await pending;
    await h.flush();
    assert.deepEqual(h.commits, []);
    assert.equal(h.requests[0].signal.aborted, true);
  }
  const h = harness();
  h.edit('x');
  await h.submit();
  assert.equal(h.requests.length, 0);
  await h.flush();
  assert.match(h.view.feedback, /two letters/);
  h.edit('unknown');
  const empty = h.submit();
  h.requests[0].respond([]);
  await empty;
  await h.flush();
  assert.match(h.view.feedback, /No matching/);
  h.edit('bapatla');
  const fail = h.submit();
  h.requests[1].respond({}, 502);
  await fail;
  await h.flush();
  assert.match(h.view.feedback, /unavailable/);
  const retry = h.submit();
  h.requests[2].respond([rawBapatla]);
  await retry;
  assert.deepEqual(h.commits, [bapatla]);
});

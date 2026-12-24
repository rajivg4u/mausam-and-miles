// Offline tests: mocked network/authentication, no provider credits or production writes.
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';

const ID = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const env = { NEXT_PUBLIC_SUPABASE_URL: 'https://example.invalid', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'public-test', SUPABASE_SERVICE_ROLE_KEY: 'secret-test' };
const json = (body, init) => new Response(JSON.stringify(body), init);
const next = () => new Response(null);
function load(path, imports = {}, config = env) {
  const source = readFileSync(new URL('../' + path, import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } });
  const exports = {};
  new Function('exports', 'require', 'process', 'fetch', outputText)(
    exports, name => {
      if (name === 'next/server') return { NextResponse: { json, next } };
      if (name === '@/lib/server-timing') return load('lib/server-timing.ts');
      if (Object.hasOwn(imports, name)) return imports[name];
      throw Error('Unexpected import: ' + name);
    }, { env: config }, () => { throw Error('Unexpected fetch'); }
  );
  return exports;
}

test('city cache normalizes case and whitespace and expires successful/empty results', () => {
  const cache = load('lib/city-search-cache.ts');
  const city = { name: 'Mysuru', country: 'India', latitude: 12.3, longitude: 76.6 };
  cache.writeCitySearch('  MySuRu  ', [city], 1000);
  assert.deepEqual(cache.readCitySearch('mysuru', 1001), [city]);
  assert.equal(cache.readCitySearch('mysuru', 601000), undefined);
  cache.writeCitySearch('New Town', [], 1000);
  assert.deepEqual(cache.readCitySearch(' new   town ', 1001), []);
  assert.equal(cache.readCitySearch('new town', 61000), undefined);
  assert.ok(cache.CITY_SEARCH_DEBOUNCE_MS >= 450);
});

test('city cache capacity and sign-out clear are bounded', () => {
  const cache = load('lib/city-search-cache.ts');
  for (let i = 0; i < 100; i++) cache.writeCitySearch('city ' + i, [], 1000);
  cache.readCitySearch('city 0', 1001);
  cache.writeCitySearch('city 100', [], 1001);
  assert.equal(cache.readCitySearch('city 1', 1002), undefined);
  assert.deepEqual(cache.readCitySearch('city 0', 1002), []);
  cache.clearCitySearchCache();
  assert.equal(cache.readCitySearch('city 0', 1002), undefined);
});

test('only the measured exact GET and POST endpoints skip redundant middleware auth; all others retain it', async () => {
  let calls = 0;
  const { middleware } = load('middleware.ts', {
    '@supabase/ssr': { createServerClient: () => ({ auth: { getUser: async () => { calls++; return { data: { user: { id: ID } } }; } } }) }
  });
  const request = (pathname, method) => ({ method, nextUrl: new URL('https://example.invalid' + pathname), cookies: { getAll: () => [] } });
  for (const path of ['/api/geocode','/api/recommendations/nearby','/api/weather','/api/places']) {
    const r = await middleware(request(path, 'GET'));
    assert.equal(r.headers.get('Cache-Control'), 'private, no-store');
    assert.equal(calls, 0);
  }
  for (const path of ['/api/journey/route','/api/journey/weather','/api/recommendations/nearby/batch']) {
    const r=await middleware(request(path,'POST'));
    assert.equal(r.headers.get('Cache-Control'),'private, no-store');
    assert.equal(calls,0);
  }
  for (const [path, method] of [['/api/reverse-geocode','GET'], ['/api/geocode','POST'], ['/api/geocode/anything','GET'], ['/api/recommendations','POST'], ['/api/weather','HEAD'], ['/api/places','POST'], ['/api/weather/anything','GET'], ['/api/places/anything','GET'], ['/','GET'], ['/api/journey/weather','GET'], ['/api/journey/route','GET'], ['/api/journey/route/extra','POST'], ['/api/recommendations/nearby/batch','GET'], ['/api/recommendations/nearby/batch/extra','POST']]) {
    await middleware(request(path, method));
  }
  assert.equal(calls, 14);
});

test('missing auth configuration still denies measured endpoints in middleware', async () => {
  const { middleware } = load('middleware.ts', {
    '@supabase/ssr': { createServerClient: () => { throw Error('auth called without config'); } }
  }, {});
  for (const [method,path] of [['GET','/api/geocode'],['GET','/api/recommendations/nearby'],['GET','/api/weather'],['GET','/api/places'],['POST','/api/journey/route'],['POST','/api/journey/weather'],['POST','/api/recommendations/nearby/batch']]) {
    const r = await middleware({ method, nextUrl: new URL('https://example.invalid' + path) });
    assert.equal(r.status, 503);
  }
});

function nearbyHandler({ hit, own = [], authorized = true, limiter = null }) {
  const calls = [];
  const { GET } = load('app/api/recommendations/nearby/route.ts', {
    '@/lib/supabase/server': {
      createClient: async () => ({
        auth: { getUser: async () => { calls.push('verify'); return { data: { user: authorized ? { id: ID } : null }, error: null }; } },
        from: () => ({ select: () => ({ contains: async () => { calls.push('personal'); return { data: own, error: null }; } }) })
      })
    },
    '@/lib/api-rate-limit': { checkApiRateLimit: async (id, scope) => { assert.equal(id, ID); assert.equal(scope, 'nearby-recommendations'); calls.push('quota'); return limiter; } },
    '@supabase/supabase-js': { createClient: () => ({ from: () => ({
      select: () => ({ eq: (_, key) => { assert.equal(key, 'v2:15.90:80.47:breakfast'); return { maybeSingle: async () => { calls.push('cache-read'); return { data: hit, error: null }; } }; } }),
      upsert: async (row, opts) => { assert.deepEqual(row, { cache_key: 'v2:15.90:80.47:breakfast' }); assert.equal(opts.ignoreDuplicates, true); calls.push('enqueue'); return { error: null }; }
    }) }) }
  });
  const request = { nextUrl: new URL('https://example.invalid/api/recommendations/nearby?lat=15.9&lon=80.47&category=breakfast') };
  return { calls, run: () => GET(request) };
}
const place = { id: 'geoapify:test', name: 'Test cafe', kind: 'cafe', source: 'Geoapify', latitude: 15.9, longitude: 80.47 };

test('fresh nearby cache uses one external cache read and no upsert', async () => {
  const { calls, run } = nearbyHandler({ hit: { places: [place], fetched_at: new Date().toISOString(), last_error: null } });
  const r = await run(); assert.equal(r.status, 200);
  const result = await r.json();
  assert.equal(result.places[0].name, place.name); assert.equal(result.partial, false);
  assert.deepEqual(calls, ['verify', 'quota', 'personal', 'cache-read']);
  assert.match(r.headers.get('server-timing'),/^auth;dur=\d+, quota;dur=\d+, personal;dur=\d+, nearby;dur=\d+, app;dur=\d+$/);
  assert.equal(r.headers.get('cache-control'),'private, no-store');
});

test('new lookup enqueues once; pending and stale rows stay partial without redundant upsert', async () => {
  for (const hit of [null, { places: [], fetched_at: null }, { places: [place], fetched_at: new Date(Date.now() - 8 * 86400000).toISOString() }]) {
    const { calls, run } = nearbyHandler({ hit });
    const result = await (await run()).json();
    assert.equal(result.partial, true);
    assert.equal(calls.includes('enqueue'), hit === null);
    if (hit?.places.length) assert.equal(result.places.length, 1);
  }
});

test('both measured endpoints still deny anonymous or rate-limited users before data/provider access', async () => {
  const denied = nearbyHandler({ authorized: false, hit: null });
  assert.equal((await denied.run()).status, 401);
  assert.deepEqual(denied.calls, ['verify']);
  const limited = nearbyHandler({ limiter: json({ error: 'limited' }, { status: 429 }), hit: null });
  assert.equal((await limited.run()).status, 429);
  assert.deepEqual(limited.calls, ['verify', 'quota']);
  const { GET } = load('app/api/geocode/route.ts', {
    '@/lib/supabase/require-user': { requireApiUser: async (scope) => {
      assert.equal(scope, 'geocode'); return json({ error: 'Authentication required' }, { status: 401 });
    } }
  });
  assert.equal((await GET({ url: 'https://example.invalid/api/geocode?q=mysuru' })).status, 401);
});

test('server auth client forwards refreshed cookies in route-handler contexts', async () => {
  const writes = [];
  let options;
  const { createClient } = load('lib/supabase/server.ts', {
    'next/headers': { cookies: async () => ({ getAll: () => [], set: (...args) => writes.push(args) }) },
    '@supabase/ssr': { createServerClient: (_, __, opts) => { options = opts; return {}; } },
  });
  await createClient();
  options.cookies.setAll([{ name: 'auth-cookie', value: 'mock', options: { path: '/' } }]);
  assert.deepEqual(writes, [['auth-cookie', 'mock', { path: '/' }]]);
});

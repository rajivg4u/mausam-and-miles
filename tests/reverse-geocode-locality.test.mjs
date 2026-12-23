// Mocked provider response: tests naming and request details without querying
// a real user's coordinates or consuming reverse-geocoding quota.
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';

const { outputText } = ts.transpileModule(
  readFileSync(new URL('../app/api/reverse-geocode/route.ts', import.meta.url), 'utf8'),
  { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } },
);
const json = (body, init) => new Response(JSON.stringify(body), init);
function handler(body, { providerStatus = 200, denied = null } = {}) {
  const calls = [];
  const exports = {};
  let authCalls = 0;
  new Function('exports', 'require', 'fetch', 'console', outputText)(
    exports,
    name => {
      if (name === 'next/server') return { NextResponse: { json } };
      if (name === '@/lib/supabase/require-user') return { requireApiUser: async scope => {
        assert.equal(scope, 'reverse-geocode');
        authCalls++;
        return denied;
      }};
      throw Error('Unexpected import: ' + name);
    },
    async (url, options) => {
      calls.push({ url: new URL(url), options });
      return json(body, { status: providerStatus });
    },
    { error() {} },
  );
  // Synthetic coordinates; no association with a user's current location.
  return { calls, get authCalls() { return authCalls; }, run: (query = 'lat=15&lon=80') =>
    exports.GET({ url: 'https://example.invalid/api/reverse-geocode?' + query }) };
}
const region = { town: 'Bapatla', state: 'Andhra Pradesh', country: 'India' };
test('one detailed address lookup prefers neighbourhood and preserves requested GPS coordinates, not provider object coordinates', async () => {
  const h = handler({
    lat: '15.01', lon: '80.01',
    address: { ...region, neighbourhood: 'Vidhya Nagar', quarter: 'Other quarter', suburb: 'Murtinagar',
      road: 'Example Road', house_number: '123', amenity: 'Example building' },
  });
  const r = await h.run();
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), {
    name: 'Vidhya Nagar', state: 'Bapatla, Andhra Pradesh', country: 'India', latitude: 15, longitude: 80,
  });
  assert.equal(h.authCalls, 1);
  assert.equal(h.calls.length, 1);
  const { url, options } = h.calls[0];
  assert.equal(url.hostname, 'nominatim.openstreetmap.org');
  assert.equal(url.searchParams.get('zoom'), '18');
  assert.equal(url.searchParams.get('layer'), 'address');
  assert.equal(url.searchParams.get('addressdetails'), '1');
  assert.equal(url.searchParams.get('accept-language'), 'en');
  assert.equal(url.searchParams.get('lat'), '15');
  assert.equal(url.searchParams.get('lon'), '80');
  assert.equal(options.cache, 'no-store');
});
test('quarter then suburb then city district are fallbacks when a neighbourhood is not supplied', async () => {
  for (const [fields, expected] of [
    [{ neighbourhood: ' ', quarter: 'Vidhya Nagar', suburb: 'Murtinagar' }, 'Vidhya Nagar'],
    [{ neighbourhood: null, suburb: 'Murtinagar', city_district: 'District' }, 'Murtinagar'],
    [{ city_district: 'District' }, 'District'],
  ]) {
    const h = handler({ address: { ...region, ...fields } });
    assert.equal((await (await h.run()).json()).name, expected);
    assert.equal(h.calls.length, 1);
  }
});
test('town/city and rural settlement fallback deduplicate the display region', async () => {
  for (const [fields, expected] of [
    [{ town: 'Bapatla' }, 'Bapatla'],
    [{ city: 'Guntur' }, 'Guntur'],
    [{ village: 'Example village' }, 'Example village'],
    [{ municipality: 'Example municipality' }, 'Example municipality'],
  ]) {
    const h = handler({ address: { ...fields, state: 'Andhra Pradesh', country: 'India' } });
    const result = await (await h.run()).json();
    assert.equal(result.name, expected);
    assert.equal(result.state, 'Andhra Pradesh');
  }
});
test('street/building data alone never becomes a locality label', async () => {
  const h = handler({ address: { road: 'Example Road', house_number: '123', state: 'Andhra Pradesh', country: 'India' } });
  assert.deepEqual(await (await h.run()).json(), {
    name: 'Current location', state: 'Andhra Pradesh', country: 'India', latitude: 15, longitude: 80,
  });
});
test('authentication, quota denial and coordinate validation still happen before provider lookup', async () => {
  const denied = json({ error: 'limited' }, { status: 429 });
  const blocked = handler({}, { denied });
  assert.equal(await blocked.run(), denied);
  assert.equal(blocked.calls.length, 0);
  for (const query of ['lat=91&lon=80','lat=15&lon=181','lat=abc&lon=80','lat=15','lon=80']) {
    const h = handler({});
    assert.equal((await h.run(query)).status, 400);
    assert.equal(h.calls.length, 0);
  }
});
test('a provider failure retains the existing error response and does not issue an extra lookup', async () => {
  const h = handler({ error: 'unavailable' }, { providerStatus: 503 });
  assert.equal((await h.run()).status, 502);
  assert.equal(h.calls.length, 1);
});

// Mocked full route + real shared authentication helper; no network or DB access.
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';

const ID = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const env = { NEXT_PUBLIC_SUPABASE_URL:'https://example.invalid', SUPABASE_SERVICE_ROLE_KEY:'server-key' };
const json = (data, init) => new Response(JSON.stringify(data), init);
function load(path, imports = {}, fetcher = () => { throw Error('Unexpected fetch'); }) {
  const source = readFileSync(new URL('../' + path, import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: { target:ts.ScriptTarget.ES2022, module:ts.ModuleKind.CommonJS } });
  const exports = {};
  new Function('exports','require','process','fetch','console',outputText)(
    exports, name => {
      if (name === 'next/server') return { NextResponse:{json} };
      if (Object.hasOwn(imports, name)) return imports[name];
      throw Error('Unexpected import: ' + name);
    }, { env }, fetcher, { error() {}, warn() {} },
  );
  return exports;
}
const timing = load('lib/server-timing.ts');
const hourly = load("lib/hourly-weather.ts");
const weatherData = {
  utc_offset_seconds:19800,
  current: { temperature_2m:24, apparent_temperature:26, relative_humidity_2m:75, wind_speed_10m:9, weather_code:0, is_day:1 },
  hourly: { time:[hourly.forecastLocalHour(Date.now()+3600000,19800)], temperature_2m:[24], precipitation_probability:[0], weather_code:[0], is_day:[1] },
  daily: { time:['2026-12-23'], temperature_2m_max:[30], temperature_2m_min:[22], weather_code:[0], precipitation_probability_max:[0] },
};
function buildRoute(scope, { verify = 'ok', denied = null, providerFailed = false } = {}) {
  const calls = [];
  const auth = load('lib/supabase/require-user.ts', {
    '@/lib/supabase/server': { createClient: async () => ({ auth: { getUser: async () => {
      calls.push('verify');
      if (verify === 'throw') throw Error('auth unavailable');
      return { data:{user:verify==='ok' ? {id:ID} : null}, error:null };
    }}}) },
    '@/lib/api-rate-limit': { checkApiRateLimit: async (userId, name) => {
      assert.equal(userId,ID); assert.equal(name,scope); calls.push('quota'); return denied;
    }},
  });
  const { GET } = load('app/api/'+scope+'/route.ts', {
    '@/lib/supabase/require-user':auth,
    '@/lib/server-timing':timing,
    '@/lib/hourly-weather':hourly,
    '@supabase/supabase-js': { createClient: () => ({ rpc: async (name,args) => {
      calls.push(name);
      assert.equal(args.p_lat,15);
      assert.equal(args.p_lon,80);
      assert.equal(args.p_radius_km,10);
      if (name === 'enqueue_geoapify_attractions_with_progress') return { data:[{ discovery_status:'complete', completed_stages:3,total_stages:3 }], error:null };
      if (name === 'nearby_attractions') return providerFailed
        ? { data:null,error:{code:'offline'} }
        : { data:[{id:1,name:'A park',category:'park',latitude:15,longitude:80,distance:1}],error:null };
      throw Error('Unexpected RPC');
    }})},
  }, async (url, options) => {
    calls.push('forecast');
    assert.equal(new URL(url).hostname,'api.open-meteo.com');
    assert.equal(options.next.revalidate,900);
    return json(weatherData,{status:providerFailed?502:200});
  });
  const url = 'https://example.invalid/api/'+scope+'?lat=15&lon=80&radius=10';
  return { calls, run: () => GET({url,nextUrl:new URL(url)}) };
}
function assertTiming(response, expected) {
  assert.equal(response.headers.get('cache-control'),'private, no-store');
  const header = response.headers.get('server-timing');
  assert.ok(header);
  const entries = header.split(', ').map(metric => {
    assert.match(metric,/^[a-z]+;dur=\d+$/);
    return metric.split(';')[0];
  });
  assert.deepEqual(entries,expected);
}

test('request-local timing is numeric, deterministic and private', async () => {
  let now=100;
  const a=timing.createServerTiming(()=>now);
  now+=5;
  await a.measure('forecast', async()=>{now+=23;return 'ok';});
  now+=7;
  const response=a.finish(json({ok:true}));
  assert.equal(response.headers.get('server-timing'),'forecast;dur=23, app;dur=35');
  assert.equal(response.headers.get('cache-control'),'private, no-store');
  const b=timing.createServerTiming(()=>now);
  assert.equal(b.finish(json({ok:true})).headers.get('server-timing'),'app;dur=0');
});

test('weather verifies auth and quota once before one forecast lookup; existing cache TTL and body stay intact',async()=>{
  const h=buildRoute('weather');
  const r=await h.run();
  assert.equal(r.status,200);
  assert.deepEqual(h.calls,['verify','quota','forecast']);
  assert.equal((await r.json()).current.temperature,24);
  assertTiming(r,['auth','quota','forecast','app']);
});

test('attractions verifies auth and quota once, then checks discovery before reading attractions',async()=>{
  const h=buildRoute('places');
  const r=await h.run();
  assert.equal(r.status,200);
  assert.deepEqual(h.calls,['verify','quota','enqueue_geoapify_attractions_with_progress','nearby_attractions']);
  assert.equal(r.headers.get('x-attractions-discovery'),'complete');
  assert.equal(r.headers.get('x-attractions-progress'),'100');
  assert.equal((await r.json())[0].name,'A park');
  assertTiming(r,['auth','quota','discovery','attractions','app']);
});

for (const scope of ['weather','places']) {
  test(scope+' independently fails closed for signed-out users, auth failure, rate denial and limiter failure',async()=>{
    for (const [opts,status,expected] of [
      [{verify:'none'},401,['verify']],
      [{verify:'throw'},503,['verify']],
      [{denied:json({error:'limited'},{status:429,headers:{'Retry-After':'15','Cache-Control':'private, no-store'}})},429,['verify','quota']],
      [{denied:json({error:'unavailable'},{status:503,headers:{'Cache-Control':'private, no-store'}})},503,['verify','quota']],
    ]) {
      const h=buildRoute(scope,opts);
      const r=await h.run();
      assert.equal(r.status,status);
      assert.deepEqual(h.calls,expected,'no provider or attraction work after denial');
      assert.equal(r.headers.get('cache-control'),'private, no-store');
      assert.equal(r.headers.get('server-timing'),null);
      if (status===429) assert.equal(r.headers.get('retry-after'),'15');
    }
  });
  test(scope+' preserves authorised downstream error status and private headers',async()=>{
    const h=buildRoute(scope,{providerFailed:true});
    const r=await h.run();
    assert.equal(r.status,scope==='weather'?502:503);
    assertTiming(r,scope==='weather'?['auth','quota','forecast','app']:['auth','quota','discovery','attractions','app']);
  });
}

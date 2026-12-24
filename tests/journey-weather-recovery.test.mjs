// Offline regression tests of journey weather's provider and browser recovery paths.
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';
const source=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json'}});
function load(path,imports={},fetcher=()=>{throw Error('Unexpected fetch');},timer=setTimeout){
  const {outputText}=ts.transpileModule(source(path),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}});
  const exports={};
  new Function('exports','require','fetch','setTimeout','clearTimeout',outputText)(exports,name=>{
    if(name==='next/server')return {NextResponse:{json:(body,init)=>new Response(JSON.stringify(body),init)}};
    if(Object.hasOwn(imports,name))return imports[name];
    throw Error('Unexpected import '+name);
  },fetcher,timer,clearTimeout);
  return exports;
}
const hour=Math.floor(Date.now()/3600000)*3600;
const arrival=new Date(hour*1000+86400000).toISOString();
const timestamp=Date.parse(arrival)/1000;
const point=(km,at=arrival)=>({point:[15-km/1000,80],distanceKm:km,arrival:at});
const baseline=[0,50,100,150,200,250,300,338.3789].map(k=>point(k));
const horizon=point(25,new Date(Date.now()+17*86400000).toISOString());
const forecast=(code=0)=>({code,temperature:25,rain:0,precipitation:0,wind:10,visibility:10000,isDay:true});
const sample=(p,code=0)=>({...p,forecast:forecast(code)});
const missing=(p,reason='provider')=>({...p,forecast:null,reason});
const answer=(samples,issue)=>json({samples,partial:samples.some(s=>s.reason==='provider'),...(issue?{issue}:{})});
const route=(checkpoints=baseline,adaptiveCandidates=[])=>({checkpoints,adaptiveCandidates});
const timing=load('lib/server-timing.ts');
function provider(respond){
  const calls=[];
  const {POST}=load('app/api/journey/weather/route.ts',{
    '@/lib/server-timing':timing,
    '@/lib/supabase/require-user':{requireApiUser:async(scope)=>{assert.equal(scope,'journey-weather');return null;}}
  },async(url,opts)=>{
    calls.push(url);assert.equal(opts.cache,'no-store');
    const p=url.searchParams;assert.equal(p.get('forecast_days'),'16');assert.equal(p.get('timezone'),'GMT');
    return respond(p.get('latitude').split(',').length,calls.length);
  });
  return {calls,run:async(checkpoints)=>(await (await POST({text:async()=>JSON.stringify({checkpoints})})).json())};
}
const row=(times=[timestamp],codes=[0])=>({hourly:{time:times,weather_code:codes,temperature_2m:[25,26],is_day:[1,1]}});
const rows=n=>Array.from({length:n},()=>row());
test('provider HTTP 503 is classified transient; successful next request returns original checkpoints and caches them',async()=>{
  const p=provider((n,attempt)=>attempt===1?json({},503):json(rows(n)));
  const first=await p.run(baseline);assert.equal(first.issue,'transient');assert.equal(first.partial,true);
  assert.deepEqual(first.samples,baseline.map(p=>missing(p)));
  const second=await p.run(baseline);assert.equal(second.partial,false);assert.equal(second.issue,undefined);
  assert.ok(second.samples.every(s=>s.forecast.code===0));assert.equal(p.calls.length,2);
  assert.deepEqual(await p.run(baseline),second);assert.equal(p.calls.length,2);
});
test('provider classifies rate limiting and permanent request failures and stops further provider batches',async()=>{
  for(const [status,issue] of [[429,'rate_limited'],[400,'unavailable'],[403,'unavailable'],[408,'transient']]){
    const p=provider(()=>json({},status));
    const b=await p.run(Array.from({length:41},(_,i)=>point(i)));
    assert.equal(b.issue,issue);assert.equal(b.partial,true);assert.equal(p.calls.length,1);
  }
});
test('transport, JSON and row-count failures stay transient with no fake forecasts',async()=>{
  for(const respond of [()=>{throw Error('connection dropped');},()=>new Response('bad json'),()=>json([])]){
    const p=provider(respond);const b=await p.run(baseline);
    assert.equal(b.issue,'transient');assert.ok(b.samples.every(s=>s.forecast===null));
  }
});
test('missing requested hours are not cached as success; horizon is not sent to provider',async()=>{
  const p=provider((n,attempt)=>json(Array.from({length:n},()=>attempt===1?row([timestamp],[null]):row())));
  const b=await p.run([baseline[0],horizon]);assert.equal(b.issue,'transient');assert.equal(b.samples[0].forecast,null);
  assert.equal(b.samples[1].reason,'horizon');assert.equal(p.calls[0].searchParams.get('latitude').split(',').length,1);
  const c=await p.run([baseline[0],horizon]);assert.equal(c.samples[0].forecast.code,0);assert.equal(c.partial,false);
  assert.equal(p.calls.length,2);await p.run([horizon]);assert.equal(p.calls.length,2);
});
test('missing new hour triggers lookup while valid cached hour stays usable on upstream failure',async()=>{
  const p=provider((n,attempt)=>attempt===1?json(rows(n)):json({},502));
  const a=baseline[0],b={...a,arrival:new Date(Date.parse(a.arrival)+3600000).toISOString()};
  await p.run([a]);const result=await p.run([a,b]);
  assert.equal(result.samples[0].forecast.code,0);assert.equal(result.samples[1].forecast,null);assert.equal(result.issue,'transient');
  assert.equal(p.calls.length,2);
});
function client(respond,{timer,signal=new AbortController().signal}={}){
  const calls=[],progress=[],delays=[];
  const weather=load('lib/journey-weather.ts',{},async(url,opts)=>{
    assert.equal(url,'/api/journey/weather');assert.equal(opts.signal,signal);
    const {checkpoints}=JSON.parse(opts.body);calls.push(checkpoints);
    return respond(checkpoints,calls.length);
  },timer??((callback,ms)=>{delays.push(ms);queueMicrotask(callback);return 0;}));
  return {calls,progress,delays,weather,run:routes=>weather.loadJourneyWeather(routes,signal,data=>progress.push(data))};
}
test('reported eight-null baseline recovers once and computes smart refinement from recovered weather',async()=>{
  const extra=[point(25),point(75)];
  const c=client((points,n)=>n===1?answer(points.map(p=>missing(p)),'transient'):answer(points.map(p=>sample(p,p.distanceKm===0?65:0))));
  const result=await c.run([route(baseline,extra)]);
  assert.deepEqual(c.calls,[baseline,baseline,[extra[0]]]);assert.deepEqual(c.delays,[1200]);
  assert.equal(c.progress[0].samples.filter(s=>s.forecast).length,0);
  assert.equal(c.progress[1].samples.length,8);assert.ok(c.progress[1].samples.every(s=>s.forecast));
  assert.equal(result.samples.length,9);assert.equal(result.partial,false);assert.equal(result.samples[0].forecast.code,65);
});
test('partial response retries only missing eligible checkpoint and retains original valid values',async()=>{
  const c=client((points,n)=>n===1?answer([sample(points[0],2),missing(points[1]),missing(points[2],'horizon')],'transient'):answer(points.map(p=>sample(p))));
  const r=await c.run([route([baseline[0],baseline[1],horizon])]);
  assert.deepEqual(c.calls,[[baseline[0],baseline[1],horizon],[baseline[1]]]);
  assert.equal(r.samples[0].forecast.code,2);assert.equal(r.samples[1].forecast.code,0);assert.equal(r.samples[2].reason,'horizon');
});
test('persistent failure stops after one recovery request; no synthetic weather',async()=>{
  const c=client(points=>answer(points.map(p=>missing(p)),'transient'));
  const r=await c.run([route()]);
  assert.equal(c.calls.length,2);assert.equal(r.partial,true);assert.ok(r.samples.every(s=>s.forecast===null));
});
test('provider or app rate-limit and non-recoverable failure are not retried',async()=>{
  for(const respond of [points=>answer(points.map(p=>missing(p)),'rate_limited'),points=>answer(points.map(p=>missing(p)),'unavailable'),()=>json({},429),()=>json({},503)]){
    const c=client(respond);
    const r=await c.run([route(Array.from({length:201},(_,i)=>point(i)))]);
    assert.equal(c.calls.length,1);assert.equal(r.samples.length,201);assert.equal(r.partial,true);assert.deepEqual(c.delays,[]);
  }
});
test('server-declared horizon is never retried, even at a client clock boundary',async()=>{
  const c=client(points=>answer(points.map(p=>missing(p,'horizon'))));
  const r=await c.run([route([baseline[0],horizon])]);
  assert.equal(c.calls.length,1);assert.equal(r.partial,false);assert.ok(r.samples.every(s=>s.reason==='horizon'));
});
test('refinement gets at most one recovery if baseline did not require retry',async()=>{
  const a=point(25);
  const c=client((points,n)=>n===2?answer(points.map(p=>missing(p)),'transient'):answer(points.map(p=>sample(p,p.distanceKm===0?65:0))));
  const r=await c.run([route(baseline,[a])]);
  assert.deepEqual(c.calls,[baseline,[a],[a]]);assert.equal(r.samples.length,9);assert.equal(r.partial,false);
});
test('retry budget is shared when both baseline and refinement fail',async()=>{
  const a=point(25);
  const c=client((points,n)=>n===2?answer(points.map(p=>sample(p,p.distanceKm===0?65:0))):answer(points.map(p=>missing(p)),'transient'));
  const r=await c.run([route(baseline,[a])]);
  assert.deepEqual(c.calls,[baseline,baseline,[a]]);assert.equal(r.partial,true);assert.equal(r.samples.at(-1).forecast,null);
});
test('recovery is aborted when a journey is replaced',async()=>{
  const controller=new AbortController();
  const c=client(points=>answer(points.map(p=>missing(p)),'transient'),{signal:controller.signal,timer:()=>{queueMicrotask(()=>controller.abort());return 0;}});
  await assert.rejects(c.run([route()]),{name:'AbortError'});assert.equal(c.calls.length,1);
});
test('page publishes progress and requests unknown grey route until weather arrives',()=>{
  const page=source('app/page.tsx'),map=source('components/MapView.tsx');
  assert.match(page,/loadJourneyWeather\(routes,controller\.signal,apply\)/);
  assert.match(page,/weatherSamples=\{showJourneyWeather\?\(weatherData\?\.samples\?\?EMPTY_JOURNEY_WEATHER\):undefined\}/);
  assert.match(map,/dashArray:dashed\|\|!s\.forecast\?"8 8":undefined/);
});

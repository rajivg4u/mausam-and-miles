// Offline provider, clock and Supabase mocks. Verifies cache isolation and fresh schedule/checkpoint semantics.
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';
const ID='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',OTHER='bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const json=(body,init)=>new Response(JSON.stringify(body),init);
function load(path,imports={},fetcher=()=>{throw Error('Unexpected fetch');},env={ORS_API_KEY:'test-key'}){
 const {outputText}=ts.transpileModule(readFileSync(new URL('../'+path,import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}});
 const exports={};
 new Function('exports','require','process','fetch',outputText)(exports,name=>{
  if(name==='next/server')return {NextResponse:{json}};
  if(Object.hasOwn(imports,name))return imports[name];
  throw Error('Unexpected import '+name);
 },{env},fetcher);return exports;
}
const roads=load('lib/journey-road-cache.ts'),timing=load('lib/server-timing.ts'),realSchedule=load('lib/journey-schedule.ts');
const {ROAD_CACHE_TTL_MS,roadGeometryKey,parseRoadGeometry,createRoadGeometryCache}=roads;
const departure=new Date(Date.now()+86400000+330*60000).toISOString().slice(0,16);
const localDate=ms=>new Date(ms+330*60000).toISOString().slice(0,16);
const later=minutes=>localDate(Date.parse(departure+'+05:30')+minutes*60000);
const city=(name,lat,lon)=>({name,country:'India',latitude:lat,longitude:lon});
const draft={origin:city('Bapatla',15.9,80.47),destination:city('Tirupati',13.63,79.42),departure,
 returnDeparture:null,returnMode:null,returnStops:[],stops:[],transport:'car',forecast:'smart',avoidTolls:false};
const stop={id:1,location:city('Nellore',14.45,79.98),purpose:'food',durationMinutes:30,nights:1,resumeTime:'08:00'};
const provider=coords=>({features:[{geometry:{coordinates:coords},properties:{segments:coords.slice(1).map(()=>({distance:102000,duration:3600})),way_points:coords.map((_,i)=>i)}}]});
function fixture({disabled=false,failFirst=false,badFirst=false}={}){
 let actor=ID,denial=null,clock=1000;
 const calls=[],requests=[];
 const auth=load('lib/supabase/require-user.ts',{
  '@/lib/supabase/server':{createClient:async()=>({auth:{getUser:async()=>{calls.push('auth');return {data:{user:actor?{id:actor}:null},error:null};}}})},
  '@/lib/api-rate-limit':{checkApiRateLimit:async(id,scope)=>{assert.equal(id,actor);assert.equal(scope,'journey-route');calls.push('quota');return denial;}}
 });
 const cache=createRoadGeometryCache({now:()=>clock});
 const imports={'@/lib/supabase/require-user':auth,'@/lib/server-timing':timing,'@/lib/journey-road-cache':{...roads,createRoadGeometryCache:()=>cache},
  '@/lib/journey-schedule':{schedule:(...args)=>{calls.push('schedule');return realSchedule.schedule(...args);}}};
 const {POST}=load('app/api/journey/route/route.ts',imports,async(url,opts)=>{
  calls.push('provider');const request=JSON.parse(opts.body);requests.push(request);
  assert.equal(opts.cache,'no-store');assert.equal(opts.method,'POST');assert.equal(request.instructions,true);
  if(failFirst&&requests.length===1)return json({}, {status:502});
  if(badFirst&&requests.length===1)return json({features:[{geometry:{coordinates:[]},properties:{segments:[],way_points:[]}}]});
  return json(provider(request.coordinates));
 },{ORS_API_KEY:'test-key',...(disabled?{ORS_ROUTE_CACHE_ENABLED:'false'}:{})});
 return {calls,requests,run:body=>POST({text:async()=>{calls.push('body');return JSON.stringify(body);}}),
  actor:id=>{actor=id;},deny:r=>{denial=r;},advance:ms=>{clock+=ms;}};
}
const metrics=r=>r.headers.get('server-timing')?.split(', ').map(s=>s.split(';')[0]);
const miss=d=>[d+'_cache',d+'_provider',d+'_decode',d+'_geometry',d+'_schedule',d];
const reused=d=>[d+'_cache',d+'_schedule',d];
const ok=async r=>{assert.equal(r.status,200);return r.json();};
test('exact key includes ordered locations, toll choice and transport; never rounds distinct coordinates',()=>{
 const coords=[[80,15],[79,14],[78,13]];
 const key=roadGeometryKey(coords,false,'car');
 assert.notEqual(key,roadGeometryKey([...coords].reverse(),false,'car'));
 assert.notEqual(key,roadGeometryKey([[80.000001,15],...coords.slice(1)],false,'car'));
 assert.notEqual(key,roadGeometryKey(coords,true,'car'));
 assert.notEqual(key,roadGeometryKey(coords,false,'motorcycle'));
});
test('cache retains road-only immutable geometry; hard expiry does not slide on access; isolates accounts',()=>{
 let now=0;const c=createRoadGeometryCache({now:()=>now});
 const legs=[{geometry:[[15,80],[16,81]],metres:1000,seconds:60,name:'private name',breakMinutes:20}];
 c.put(ID,'key',legs);
 assert.equal(c.get(OTHER,'key'),undefined);
 assert.deepEqual(c.get(ID,'key'),[{geometry:[[15,80],[16,81]],metres:1000,seconds:60}]);
 legs[0].geometry[0][0]=99;assert.equal(c.get(ID,'key')[0].geometry[0][0],15);
 assert.throws(()=>{c.get(ID,'key')[0].geometry[0][0]=99;},TypeError);
 now=ROAD_CACHE_TTL_MS-1;assert.ok(c.get(ID,'key'));
 now=ROAD_CACHE_TTL_MS;assert.equal(c.get(ID,'key'),undefined);
});
test('cache bounds account capacity, global points and entries without eviction on uncacheable response',()=>{
 const c=createRoadGeometryCache({maxEntries:3,maxPoints:6,maxPerAccount:2});
 const leg=n=>[{geometry:Array.from({length:n},(_,i)=>[15+i*.01,80]),metres:1000,seconds:60}];
 c.put(ID,'a',leg(2));c.put(ID,'b',leg(2));c.get(ID,'a');c.put(ID,'c',leg(2));
 assert.equal(c.get(ID,'b'),undefined);assert.ok(c.get(ID,'a'));
 c.put(OTHER,'d',leg(4));assert.ok(c.get(OTHER,'d'));assert.equal(c.get(ID,'c'),undefined);
 c.put(OTHER,'big',leg(7));assert.equal(c.get(OTHER,'big'),undefined);assert.ok(c.get(OTHER,'d'));
});
test('provider parser rejects invalid or incomplete geometry rather than caching it',()=>{
 const valid=provider([[80,15],[81,16],[82,17]]);
 assert.deepEqual(parseRoadGeometry(valid,3)[0],{geometry:[[15,80],[16,81]],metres:102000,seconds:3600});
 for(const mutate of [f=>f.properties.way_points=[0,2,1],f=>f.properties.way_points=[0,1,9],f=>f.properties.segments[0].distance=-1,f=>f.geometry.coordinates[0]=[999,15],f=>f.geometry.coordinates[0]=null,f=>f.properties.segments=[]]){
  const bad=structuredClone(valid);mutate(bad.features[0]);assert.throws(()=>parseRoadGeometry(bad,3));
 }
});
test('departure and forecast detail changes reuse roads, recalculate schedule and checkpoint timestamps',async()=>{
 const h=fixture(),r1=await h.run(draft),first=await ok(r1);
 const r2=await h.run({...draft,departure:later(180),forecast:'detailed',origin:{...draft.origin,name:'Renamed origin'}}),second=await ok(r2);
 assert.deepEqual(metrics(r1),['auth','quota',...miss('outbound'),'app']);
 assert.deepEqual(metrics(r2),['auth','quota',...reused('outbound'),'app']);
 assert.equal(h.requests.length,1);assert.equal(h.calls.filter(c=>c==='auth').length,2);assert.equal(h.calls.filter(c=>c==='quota').length,2);
 assert.equal(h.calls.filter(c=>c==='schedule').length,2);
 const delta=180*60000;
 assert.equal(Date.parse(second.outbound.arrival)-Date.parse(first.outbound.arrival),delta);
 assert.equal(Date.parse(second.outbound.checkpoints[0].arrival)-Date.parse(first.outbound.checkpoints[0].arrival),delta);
 assert.equal(second.outbound.originName,'Renamed origin');assert.ok(second.outbound.checkpoints.some(p=>p.distanceKm===25));
 assert.equal(first.outbound.checkpoints.some(p=>p.distanceKm===25),false);
 assert.ok(second.notices.some(n=>n.includes('within the last 10 minutes')));
});
test('stop duration, overnight and resume time are recalculated without changing ordered geometry',async()=>{
 const h=fixture(),base={...draft,stops:[stop]};
 const first=await ok(await h.run(base));
 const longer=await ok(await h.run({...base,stops:[{...stop,durationMinutes:90,location:{...stop.location,name:'Renamed stop'}}]}));
 assert.equal(Date.parse(longer.outbound.arrival)-Date.parse(first.outbound.arrival),60*60000);
 assert.equal(longer.outbound.stops[0].name,'Renamed stop');
 const overnight=await ok(await h.run({...base,stops:[{...stop,purpose:'overnight',nights:1,resumeTime:'08:00'}]}));
 const late=await ok(await h.run({...base,stops:[{...stop,purpose:'overnight',nights:1,resumeTime:'10:00'}]}));
 assert.equal(Date.parse(late.outbound.arrival)-Date.parse(overnight.outbound.arrival),7200000);
 assert.ok(late.outbound.checkpoints.some(c=>c.arrival===late.outbound.stops[0].departure));
 assert.equal(h.requests.length,1);
});
test('changed coordinates, ordered stops, toll preference and transport fetch fresh; expiry renews',async()=>{
 const h=fixture(),base={...draft,stops:[stop,{...stop,id:2,location:city('Town',14,79.7)}]};
 await ok(await h.run(base));
 await ok(await h.run({...base,stops:[...base.stops].reverse()}));
 await ok(await h.run({...base,avoidTolls:true}));
 assert.deepEqual(h.requests[2].options.avoid_features,['tollways']);
 await ok(await h.run({...base,transport:'motorcycle'}));
 await ok(await h.run({...base,destination:{...base.destination,latitude:base.destination.latitude+.0001}}));
 assert.equal(h.requests.length,5);
 h.advance(ROAD_CACHE_TTL_MS);await ok(await h.run(base));assert.equal(h.requests.length,6);
});
test('round-trip legs cached separately; invalid revised return still rejected before inbound cache or provider',async()=>{
 const h=fixture(),round={...draft,returnMode:'direct',returnDeparture:later(240)};
 const first=await ok(await h.run(round));
 const r=await h.run({...round,returnDeparture:later(360)}),second=await ok(r);
 assert.deepEqual(metrics(r),['auth','quota',...reused('outbound'),...reused('inbound'),'app']);
 assert.equal(h.requests.length,2);assert.equal(Date.parse(second.inbound.departure)-Date.parse(first.inbound.departure),7200000);
 const invalid=await h.run({...round,returnDeparture:later(30)});
 assert.equal(invalid.status,400);assert.deepEqual(metrics(invalid),['auth','quota',...reused('outbound'),'app']);
 assert.equal(h.requests.length,2);
});
test('auth and quota continue before cache access; warmed geometry never reused across accounts',async()=>{
 const h=fixture();await ok(await h.run(draft));
 h.deny(json({error:'limited'},{status:429,headers:{'Retry-After':'60'}}));
 const denied=await h.run(draft);assert.equal(denied.status,429);assert.equal(denied.headers.get('server-timing'),null);assert.equal(denied.headers.get('retry-after'),'60');
 h.deny(null);h.actor(null);assert.equal((await h.run(draft)).status,401);
 h.actor(OTHER);assert.equal((await h.run(draft)).status,200);assert.equal(h.requests.length,2);
 h.actor(ID);await ok(await h.run(draft));assert.equal(h.requests.length,2);
});
test('provider error and malformed response do not poison the cache; configuration can disable reuse',async()=>{
 for(const option of [{failFirst:true},{badFirst:true}]){
  const h=fixture(option);assert.equal((await h.run(draft)).status,502);
  await ok(await h.run(draft));await ok(await h.run(draft));assert.equal(h.requests.length,2);
 }
 const h=fixture({disabled:true});await ok(await h.run(draft));await ok(await h.run(draft));assert.equal(h.requests.length,2);
});

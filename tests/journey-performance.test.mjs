// Mocked provider, authentication and quota requests. No network or production writes.
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';
const ID='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const env={ORS_API_KEY:'mock-key'};
const json=(body,init)=>new Response(JSON.stringify(body),init);
const source=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
function load(path,imports={},fetcher=()=>{throw Error('Unexpected fetch');}){
  const {outputText}=ts.transpileModule(source(path),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}});
  const exports={};
  new Function('exports','require','process','fetch',outputText)(exports,name=>{
    if(name==='next/server')return {NextResponse:{json}};
    if(Object.hasOwn(imports,name))return imports[name];
    throw Error('Unexpected import: '+name);
  },{env},fetcher);
  return exports;
}
const timing=load('lib/server-timing.ts');
const schedule=load('lib/journey-schedule.ts');
const roads=load('lib/journey-road-cache.ts');
const legTiming=d=>[d+'_cache',d+'_provider',d+'_decode',d+'_geometry',d+'_schedule',d];
const city=(name,latitude,longitude)=>({name,latitude,longitude,country:'India'});
const departure=new Date(Date.now()+86400000+330*60000).toISOString().slice(0,16);
const returning=new Date(Date.now()+2*86400000+330*60000).toISOString().slice(0,16);
const draft={origin:city('Bapatla',15.9,80.47),destination:city('Tirupati',13.63,79.42),departure,
  returnDeparture:null,returnMode:null,returnStops:[],stops:[],transport:'car',forecast:'smart',avoidTolls:false};
function handler(scope,{verify='ok',denial=null,failProvider=false}={}){
  const calls=[];
  const auth=load('lib/supabase/require-user.ts',{
    '@/lib/supabase/server':{createClient:async()=>({auth:{getUser:async()=>{
      calls.push('auth');if(verify==='throw')throw Error('offline');
      return {data:{user:verify==='ok'?{id:ID}:null},error:null};
    }}})},
    '@/lib/api-rate-limit':{checkApiRateLimit:async(id,s)=>{
      assert.equal(id,ID);assert.equal(s,scope);calls.push('quota');return denial;
    }},
  });
  const path=scope==='journey-route'?'route':'weather';
  const {POST}=load('app/api/journey/'+path+'/route.ts',{
    '@/lib/supabase/require-user':auth,'@/lib/server-timing':timing,'@/lib/journey-schedule':schedule,'@/lib/journey-road-cache':roads
  },async(url,options)=>{
    calls.push('provider');
    if(failProvider)return json({}, {status:502});
    if(path==='route'){
      assert.equal(options.method,'POST');
      assert.equal(options.cache,'no-store');
      const {coordinates}=JSON.parse(options.body);
      return json({features:[{geometry:{coordinates},properties:{
        way_points:coordinates.map((_,i)=>i),
        segments:coordinates.slice(1).map(()=>({distance:102000,duration:3600}))
      }}]});
    }
    const coords=new URL(url).searchParams.get('latitude').split(',');
    assert.ok(coords.length<=40);
    return json(coords.map(()=>({hourly:{time:[Math.floor(Date.now()/3600000)*3600],weather_code:[0],temperature_2m:[25],is_day:[1]}})));
  });
  return {calls,run:body=>POST({text:async()=>{calls.push('body');return JSON.stringify(body);}})};
}
function assertTiming(r,metrics){
  assert.equal(r.headers.get('cache-control'),'private, no-store');
  assert.deepEqual(r.headers.get('server-timing').split(', ').map(s=>{
    assert.match(s,/^[a-z_]+;dur=\d+$/);return s.split(';')[0];
  }),metrics);
}
test('both POST routes verify auth and quota before reading body or calling providers',async()=>{
  for(const scope of ['journey-route','journey-weather']){
    for(const [opt,status,expected] of [[{verify:'anonymous'},401,['auth']],[{verify:'throw'},503,['auth']],
      [{denial:json({error:'limited'},{status:429,headers:{'Retry-After':'75','Cache-Control':'private, no-store'}})},429,['auth','quota']]]){
      const h=handler(scope,opt);const r=await h.run({});
      assert.equal(r.status,status);assert.deepEqual(h.calls,expected);assert.equal(r.headers.get('server-timing'),null);
      if(status===429)assert.equal(r.headers.get('retry-after'),'75');
    }
  }
});
test('outbound route records auth, quota and routing duration without changing response shape',async()=>{
  const h=handler('journey-route');const r=await h.run(draft);
  assert.equal(r.status,200);assertTiming(r,['auth','quota',...legTiming('outbound'),'app']);
  assert.deepEqual(h.calls,['auth','quota','body','provider']);
  const b=await r.json();assert.equal(b.outbound.distanceKm,102);assert.equal(b.inbound,null);assert.ok(b.outbound.adaptiveCandidates.length);assert.equal(b.outbound.originName,'Bapatla');
});
test('round trip still routes both legs in order and rejects invalid return before second provider request',async()=>{
  const h=handler('journey-route');const r=await h.run({...draft,returnMode:'direct',returnDeparture:returning});
  assert.equal(r.status,200);assertTiming(r,['auth','quota',...legTiming('outbound'),...legTiming('inbound'),'app']);
  assert.equal((await r.json()).inbound.originName,'Tirupati');
  assert.deepEqual(h.calls,['auth','quota','body','provider','provider']);
  const invalid=handler('journey-route');const early=new Date(Date.parse(departure+'+05:30')+30*60000+330*60000).toISOString().slice(0,16);
  const denied=await invalid.run({...draft,returnMode:'direct',returnDeparture:early});
  assert.equal(denied.status,400);assertTiming(denied,['auth','quota',...legTiming('outbound'),'app']);
  assert.deepEqual(invalid.calls,['auth','quota','body','provider']);
});
test('route provider failure remains a private timed 502 with existing error',async()=>{
  const h=handler('journey-route',{failProvider:true});const r=await h.run(draft);
  assert.equal(r.status,502);assertTiming(r,['auth','quota','outbound_cache','outbound_provider','outbound','app']);
  assert.equal((await r.json()).error,'Routing provider could not calculate this route.');
});
test('journey weather retains deduplication, 40-location batches, cached data and forecast horizon',async()=>{
  const h=handler('journey-weather');
  const arrival=new Date().toISOString();
  const checkpoints=Array.from({length:41},(_,i)=>({point:[15+i/100,80],distanceKm:i,arrival}));
  checkpoints.push({...checkpoints[0],distanceKm:100},{...checkpoints[0],arrival:new Date(Date.now()+17*86400000).toISOString()});
  const first=await h.run({checkpoints});assert.equal(first.status,200);assertTiming(first,['auth','quota','forecast','app']);
  const b=await first.json();assert.equal(b.partial,false);assert.equal(b.samples.length,43);assert.equal(b.samples[0].forecast.temperature,25);assert.equal(b.samples.at(-1).reason,'horizon');
  assert.deepEqual(h.calls,['auth','quota','body','provider','provider']);
  const second=await h.run({checkpoints});assertTiming(second,['auth','quota','forecast','app']);
  assert.deepEqual(await second.json(),b);assert.equal(h.calls.filter(c=>c==='provider').length,2);
});
test('weather provider errors preserve partial results and stop additional provider batches',async()=>{
  const h=handler('journey-weather',{failProvider:true});
  const checkpoints=Array.from({length:41},(_,i)=>({point:[15+i/100,80],distanceKm:i,arrival:new Date().toISOString()}));
  const r=await h.run({checkpoints});assertTiming(r,['auth','quota','forecast','app']);
  const b=await r.json();assert.equal(b.partial,true);assert.equal(b.samples.length,41);assert.ok(b.samples.every(s=>s.reason==='provider'));
  assert.equal(h.calls.filter(c=>c==='provider').length,1);
});
test('timeline, map and recommendation cards share memoized event calculation, not one copy per card',()=>{
  const page=source('app/page.tsx'),cards=source('components/StopRecommendations.tsx'),recommend=source('components/RecommendPlace.tsx');
  assert.match(page,/const groupEvents=useMemo\(\(\)=>groups\.map\(journeyEvents\),\[groups\]\)/);
  assert.match(page,/groupEvents\[i\]\.map/);
  assert.match(page,/<StopRecommendations [^>]*groups=\{groups\} events=\{events\}/);
  assert.match(cards,/nearest=\{byId\.get\(g\.label\+':suggested:'\+s\.id\)\?\.point\}/);
  assert.doesNotMatch(cards,/journeyEvents\(/);
  assert.doesNotMatch(recommend,/pointAtDistance\(/);
  // Guard the shared field semantics: the event location remains the original distance-based break position.
  const {journeyEvents,pointAtDistance}=load('lib/journey-events.ts');
  const route=schedule.schedule([{geometry:[[15,80],[15.5,80.5],[16,81]],metres:100000,seconds:7200,name:'Destination',breakMinutes:0}],new Date().toISOString(),25);
  const suggestion={id:'rest-1',arrival:new Date(Date.parse(route.departure)+3600000).toISOString(),distanceKm:50,durationMinutes:20,title:'Rest break',kind:'rest'};
  const event=journeyEvents({route,label:'Outbound',suggestions:[suggestion]}).find(e=>e.id==='Outbound:suggested:rest-1');
  assert.deepEqual(event.point,pointAtDistance(route,50));
  assert.equal(event.arrival,suggestion.arrival);
});

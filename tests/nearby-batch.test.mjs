// Offline: mocked Supabase, provider cache and clock. No live service/credits.
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';
const ID='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const env={NEXT_PUBLIC_SUPABASE_URL:'https://example.invalid',SUPABASE_SERVICE_ROLE_KEY:'mock-key'};
const json=(body,init)=>new Response(JSON.stringify(body),init);
function load(path,imports={}){
 const source=readFileSync(new URL('../'+path,import.meta.url),'utf8');
 const {outputText}=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}});
 const exports={};
 new Function('exports','require','process','fetch','console',outputText)(exports,name=>{
  if(name==='server-only')return {};
  if(name==='next/server')return {NextResponse:{json}};
  if(Object.hasOwn(imports,name))return imports[name];
  throw Error('Unexpected import: '+name);
 },{env},()=>{throw Error('Unexpected live fetch');},{error(){},warn(){}});
 return exports;
}
const types=load('lib/nearby-batch-types.ts'),timing=load('lib/server-timing.ts');
const {nearbyKey,discoveryKey}=types;
const query=(i=0,category='rest')=>({lat:15.9+i*.02,lon:80.47,category});
const place={id:'public:1',name:'Restaurant',latitude:15.9,longitude:80.47,kind:'restaurant',source:'Geoapify'};
const hit=q=>({cache_key:discoveryKey(q),places:[{...place,latitude:q.lat,longitude:q.lon}],fetched_at:new Date().toISOString(),last_error:null});
function server({user=ID,denial=null,own=[],rows=[],readError=null,ownError=null,count,legacyRows=own}={}){
 const calls=[];
 const authDb={auth:{getUser:async()=>{calls.push('auth');return {data:{user:user?{id:user}:null},error:null};}},
  from:table=>{assert.equal(table,'place_recommendations');return {select:()=>({eq:(col,val)=>{assert.equal(col,'user_id');assert.equal(val,ID);return {
    overlaps:async(col,categories)=>{calls.push(['personal',categories]);return {data:own,error:ownError,count:count??own.length};},
    contains:async(col,categories)=>{calls.push(['legacy',categories]);return {data:legacyRows,error:null};}
  };}})};}};
 const admin={from:table=>{assert.equal(table,'nearby_discovery_cache');return {
  select:()=>({in:async(col,keys)=>{calls.push(['cache',keys]);return {data:rows.filter(r=>keys.includes(r.cache_key)),error:readError};}}),
  upsert:async(entries,opts)=>{assert.equal(opts.ignoreDuplicates,true);calls.push(['enqueue',entries]);return {error:null};}
 };}};
 const {POST}=load('app/api/recommendations/nearby/batch/route.ts',{
  '@/lib/supabase/server':{createClient:async()=>authDb},
  '@/lib/api-rate-limit':{checkNearbyBatchRateLimit:async(id,cost)=>{assert.equal(id,ID);calls.push(['quota',cost]);return denial;}},
  '@/lib/server-timing':timing,'@/lib/nearby-batch-types':types,
  '@supabase/supabase-js':{createClient:()=>admin},
 });
 const run=(lookups,origin='https://example.invalid')=>POST({headers:new Headers({origin}),nextUrl:new URL('https://example.invalid/api/recommendations/nearby/batch'),text:async()=>{calls.push('body');return JSON.stringify({lookups});}});
 return {run,calls};
}
test('12 initial stops need one verified auth, weighted admission, personal query, cache read and batch enqueue',async()=>{
 const h=server(),items=Array.from({length:12},(_,i)=>query(i,i%2?'lunch':'rest'));
 const r=await h.run(items);assert.equal(r.status,200);
 const b=await r.json();assert.equal(b.results.length,12);assert.ok(b.results.every(x=>x.partial&&x.places.length===0));
 assert.deepEqual(h.calls,['auth','body',['quota',12],['personal',['rest','lunch']],['cache',items.map(discoveryKey)],['enqueue',items.map(q=>({cache_key:discoveryKey(q)}))]]);
 assert.match(r.headers.get('server-timing'),/^auth;dur=\d+, quota;dur=\d+, personal;dur=\d+, nearby;dur=\d+, app;dur=\d+$/);
 assert.equal(r.headers.get('cache-control'),'private, no-store');
});
test('same exact lookup charged once; rounded cache reused without merging exact distance results',async()=>{
 const a=query(),b={...a,lat:15.901};
 const h=server({rows:[hit(a)]});const r=await h.run([a,a,b]);
 const result=(await r.json()).results;assert.equal(result.length,2);
 assert.deepEqual(h.calls,['auth','body',['quota',2],['personal',['rest']],['cache',[discoveryKey(a)]]]);
 assert.ok(result.every(x=>!x.partial));assert.equal(result[0].places[0].distanceKm,0);assert.ok(result[1].places[0].distanceKm>0);
});
test('legacy owner ranking, 15 km filter, distinct categories and personal-first results are preserved',async()=>{
 const a=query(0,'rest'),b=query(0,'lunch'),own=[{rating:5,categories:['rest'],community_places:{id:'p',name:'My cafe',latitude:15.901,longitude:80.47}}];
 const h=server({own,rows:[hit(a),hit(b)]});const results=(await (await h.run([a,b])).json()).results;
 assert.equal(results[0].places[0].source,'Your recommendation');assert.equal(results[0].places[0].rating,5);
 assert.ok(results[1].places.every(p=>p.source!=='Your recommendation'));
});
test('3 nearby personal places avoid external cache access for that lookup',async()=>{
 const a=query(),own=[0,1,2].map(i=>({rating:4,categories:['rest'],community_places:{id:'p'+i,name:'Cafe '+i,latitude:a.lat+i*.001,longitude:a.lon}}));
 const h=server({own});const r=(await(await h.run([a])).json()).results[0];
 assert.equal(r.places.length,3);assert.equal(r.partial,false);assert.deepEqual(h.calls,['auth','body',['quota',1],['personal',['rest']]]);
});
test('cached complete, pending and stale rows do not enqueue again; only missing rows are queued',async()=>{
 const [a,b,c,d]=[0,1,2,3].map(i=>query(i));
 const h=server({rows:[hit(a),{...hit(b),fetched_at:null,places:[]},{...hit(c),last_error:'temporary'}]});
 const results=(await(await h.run([a,b,c,d])).json()).results;
 assert.deepEqual(results.map(x=>x.partial),[false,true,true,true]);
 assert.deepEqual(h.calls.at(-1),['enqueue',[{cache_key:discoveryKey(d)}]]);
});
test('cache failure yields partial and does not enqueue unknown rows',async()=>{
 const h=server({readError:{code:'timeout'}});assert.equal((await(await h.run([query()])).json()).results[0].partial,true);
 assert.equal(h.calls.some(c=>Array.isArray(c)&&c[0]==='enqueue'),false);
});
test('oversized, invalid, cross-origin, unauthenticated and rate denied requests never access data',async()=>{
 for(const [items,origin,status,opts,calls] of [
  [[query()],'https://other.invalid',403,{},[]],
  [[query()],undefined,401,{user:null},['auth']],
  [Array.from({length:16},(_,i)=>query(i)),undefined,400,{},['auth','body']],
  [[{...query(),lat:120}],undefined,400,{},['auth','body']],
  [[query()],undefined,429,{denial:json({error:'limited'},{status:429,headers:{'Retry-After':'30'}})},['auth','body',['quota',1]]],
  [[query()],undefined,503,{denial:json({error:'unavailable'},{status:503})},['auth','body',['quota',1]]],
 ]){
  const h=server(opts),r=await h.run(items,origin);
  assert.equal(r.status,status);assert.deepEqual(h.calls,calls);assert.equal(r.headers.get('server-timing'),null);
  if(status===429)assert.equal(r.headers.get('retry-after'),'30');
 }
});
test('weighted helper uses only verified identity and server-computed cost; malformed response fails closed',async()=>{
 const calls=[];
 const helper=load('lib/api-rate-limit.ts',{'@supabase/supabase-js':{createClient:()=>({rpc:async(name,args)=>{calls.push([name,args]);return {data:[{allowed:true,retry_after_seconds:0}],error:null};}})}});
 assert.equal(await helper.checkNearbyBatchRateLimit(ID,12),null);
 assert.deepEqual(calls,[['consume_nearby_batch_rate_limit',{p_user_id:ID,p_cost:12}]]);
 assert.equal((await helper.checkNearbyBatchRateLimit(ID,16)).status,503);
 assert.equal(calls.length,1);
 const bad=load('lib/api-rate-limit.ts',{'@supabase/supabase-js':{createClient:()=>({rpc:async()=>({data:null,error:{code:'PGRST202'}})})}});
 assert.equal((await bad.checkNearbyBatchRateLimit(ID,1)).status,503);
});

const {createNearbyBatchController}=load('lib/nearby-batch-controller.ts',{'./nearby-batch-types':types});
const complete=q=>({key:nearbyKey(q),places:[{...place,distanceKm:0}],partial:false});
function clock(handler){
 let t=0,id=0;const timers=new Map(),calls=[];
 const controller=createNearbyBatchController({
  now:()=>t,setTimer:(fn,delay)=>{timers.set(++id,{due:t+delay,fn});return id;},clearTimer:id=>timers.delete(id),jitter:()=>0,
  request:async(items,signal)=>{calls.push(items);return handler?handler(items,signal,calls.length):{ok:true,status:200,json:async()=>({results:items.map(complete)})};}
 });
 async function advance(ms){
  const end=t+ms;
  // Flush resolved async requests before advancing to the next scheduled task.
  for(let guard=0;guard<200;guard++){
   for(let j=0;j<12;j++)await Promise.resolve();
   const next=[...timers].sort((a,b)=>a[1].due-b[1].due)[0];
   if(!next||next[1].due>end){t=end;return;}
   t=next[1].due;timers.delete(next[0]);next[1].fn();
  }
  throw Error('Too many timers');
 }
 return {controller,calls,advance};
}
test('12 stop requests coalesce into one batch; only partial results poll',async()=>{
 const items=Array.from({length:12},(_,i)=>query(i));
 const h=clock((items,signal,n)=>({ok:true,status:200,json:async()=>({results:items.map((q,i)=>({...complete(q),partial:n===1&&i===3}))})}));
 h.controller.setActive(items);await h.advance(100);
 assert.equal(h.calls.length,1);assert.equal(h.calls[0].length,12);
 await h.advance(45000);assert.deepEqual(h.calls[1],[items[3]]);
 await h.advance(90000);assert.equal(h.calls.length,2);
});
test('outbound/return/full view switches reuse completed results and pause inactive polling',async()=>{
 const h=clock(),out=[query(0),query(1)],back=[query(2),query(3)];
 h.controller.setActive(out);await h.advance(100);
 h.controller.setActive(back);await h.advance(100);
 h.controller.setActive([...out,...back]);await h.advance(100);
 assert.deepEqual(h.calls,[out,back]);assert.equal(h.controller.getSnapshot().size,4);
 h.controller.invalidate();await h.advance(100);assert.equal(h.calls.length,3);assert.equal(h.calls[2].length,4);
});
test('large views split into sequential batches with maximum 15 lookups',async()=>{
 const h=clock(),items=Array.from({length:32},(_,i)=>query(i));
 h.controller.setActive(items);await h.advance(500);
 assert.deepEqual(h.calls.map(c=>c.length),[15,15,2]);
});
test('rate limited batches respect shared cooldown and do not start new direction early',async()=>{
 const h=clock((items,signal,n)=>n===1?{status:429,ok:false,headers:new Headers({'Retry-After':'60'})}:{ok:true,status:200,json:async()=>({results:items.map(complete)})});
 h.controller.setActive([query()]);await h.advance(100);
 h.controller.setActive([query(1)]);await h.advance(59900);assert.equal(h.calls.length,1);
 await h.advance(100);assert.equal(h.calls.length,2);
});
test('scope cleanup aborts in-flight work and discards stale response; new controller contains no previous results',async()=>{
 let resolve,signal;
 const h=clock((items,s)=>{signal=s;return new Promise(r=>resolve=r);});
 h.controller.setActive([query()]);await h.advance(100);
 h.controller.pause();assert.equal(signal.aborted,true);
 resolve({ok:true,status:200,json:async()=>({results:[complete(query())]})});await h.advance(100);
 assert.equal(h.controller.getSnapshot().get(nearbyKey(query())).result,null);
 const separate=clock();assert.equal(separate.controller.getSnapshot().size,0);
});
test('truncated personal union falls back to category queries rather than hiding recommendations',async()=>{
 const a=query(0,'rest'),b=query(0,'lunch');
 const own=[{rating:5,categories:['rest'],community_places:{id:'one',name:'Rest cafe',latitude:a.lat,longitude:a.lon}}];
 const legacyRows=[...own,{rating:5,categories:['lunch'],community_places:{id:'two',name:'Lunch cafe',latitude:b.lat,longitude:b.lon}}];
 const h=server({own,count:2,legacyRows,rows:[hit(a),hit(b)]});
 const results=(await(await h.run([a,b])).json()).results;
 assert.equal(results[0].places[0].name,'Rest cafe');assert.equal(results[1].places[0].name,'Lunch cafe');
 assert.deepEqual(h.calls.filter(c=>Array.isArray(c)&&c[0]==='legacy'),[['legacy',['rest']],['legacy',['lunch']]]);
});
test('partial background polling ends at ten attempts without changing completed results',async()=>{
 const h=clock(items=>({ok:true,status:200,json:async()=>({results:items.map(q=>({key:nearbyKey(q),places:[],partial:true}))})}));
 h.controller.setActive([query()]);await h.advance(100);
 for(let i=0;i<11;i++)await h.advance(45000);
 assert.equal(h.calls.length,10);
 const state=h.controller.getSnapshot().get(nearbyKey(query()));assert.equal(state.status,'done');assert.equal(state.result.partial,true);
});
test('direction change does not cancel pending batch; inactive partial results are not polled',async()=>{
 let resolve,signal;
 const a=query(),b=query(1);
 const h=clock((items,s,n)=>{if(n===1){signal=s;return new Promise(r=>resolve=r);}
  return {ok:true,status:200,json:async()=>({results:items.map(complete)})};
 });
 h.controller.setActive([a]);await h.advance(100);
 h.controller.setActive([b]);assert.equal(signal.aborted,false);await h.advance(100);assert.equal(h.calls.length,1);
 resolve({ok:true,status:200,json:async()=>({results:[{...complete(a),partial:true}]})});
 await h.advance(100);assert.deepEqual(h.calls,[ [a],[b] ]);
 await h.advance(90000);assert.equal(h.calls.length,2);
 assert.equal(h.controller.getSnapshot().get(nearbyKey(a)).result.partial,true);
});
test('session rejection discards earlier private results and stops remaining active requests',async()=>{
 const h=clock((items,s,n)=>n===1?{ok:true,status:200,json:async()=>({results:items.map(complete)})}:{ok:false,status:401});
 h.controller.setActive([query()]);await h.advance(100);
 h.controller.setActive([query(),query(1)]);await h.advance(100);
 const cached=h.controller.getSnapshot();assert.equal(cached.get(nearbyKey(query())).result,null);
 assert.equal(cached.get(nearbyKey(query(1))).status,'error');
 await h.advance(90000);assert.equal(h.calls.length,2);
});
test('unrated private favourites still appear first for their category without a fabricated rating',async()=>{
 const a=query(0,'dinner'),own=[{rating:null,categories:['dinner'],community_places:{id:'unrated',name:'Favourite highway stop',latitude:a.lat,longitude:a.lon}}];
 const h=server({own,rows:[hit(a)]});
 const result=(await (await h.run([a])).json()).results[0];
 assert.equal(result.places[0].source,'Your recommendation');
 assert.equal(result.places[0].name,'Favourite highway stop');
 assert.equal(Object.hasOwn(result.places[0],'rating'),false);
});

// Run with Node.js 22.13+ (native TypeScript stripping); no dependencies or network.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';

const source=await readFile(new URL('../supabase/functions/geoapify-attractions-worker/index.ts',import.meta.url),'utf8');
const js=stripTypeScriptTypes(source.replace(/^import[^\n]+\n/,'').replace('Deno.serve(async req=>{','globalThis.__handler=async req=>{').replace(/\}\);\s*$/,'};'));
const compile=new Function('Deno','createClient','fetch',js);
const feature=(name,category,id,lat=12.30,lon=76.64)=>({properties:{name,place_id:id,lat,lon,categories:[category],country_code:'in'}});
const response=(features)=>Response.json({type:'FeatureCollection',features});
const job={tile_y:615,tile_x:3832,radius_km:10,stage:0,lease_token:'test-token'};
function setup({provider=response([]),allowed=true,claimed=job,secret='token',key='test-key',finish=true}={}){
 const calls=[],requests=[];
 const db={rpc:async(name,args)=>{
   calls.push({name,args});
   if(name==='claim_geoapify_attraction_job')return {data:claimed?[claimed]:[],error:null};
   if(name==='reserve_geoapify_credit')return {data:allowed,error:null};
   if(name==='finish_geoapify_attraction_job')return {data:finish,error:null};
   throw Error('Unexpected RPC '+name);
 }};
 compile({env:{get:n=>({ATTRACTIONS_WORKER_TOKEN:secret,GEOAPIFY_API_KEY:key,SUPABASE_URL:'https://example.invalid',SUPABASE_SERVICE_ROLE_KEY:'unused'})[n]}},()=>db,async url=>{requests.push(new URL(url));return provider;});
 const handler=globalThis.__handler;
 return {calls,requests,invoke:(token='token',method='POST')=>handler(new Request('https://test.invalid',{method,headers:{'x-worker-token':token}}))};
}
test('rejects missing or invalid worker token before DB or provider access',async()=>{
 const s=setup();assert.equal((await s.invoke('wrong')).status,401);assert.equal((await s.invoke('token','GET')).status,401);assert.equal(s.calls.length,0);assert.equal(s.requests.length,0);
});
test('idle does not reserve credits',async()=>{
 const s=setup({claimed:null});assert.equal((await (await s.invoke()).json()).status,'idle');assert.equal(s.calls.length,1);assert.equal(s.requests.length,0);
});
test('normalizes named attractions, excludes generic, duplicate, irrelevant and distant results',async()=>{
 const s=setup({provider:response([
   feature('Mysore Palace','tourism.sights.castle','palace'),
   feature('Mysore Palace','tourism.sights.castle','palace'),
   feature('Gallery of Art','entertainment.culture.gallery','gallery'),
   feature('Chamundi Temple','tourism.sights.place_of_worship.temple','temple'),
   feature('Gate Building','tourism.sights.building','gate'),
   feature('','tourism.sights','unnamed'),
   feature('Some Cafe','catering.cafe','cafe'),
   feature('Distant Monument','tourism.sights.memorial','far',14,78),
   feature('Ooty Museum','entertainment.museum','nan',NaN),
   {...feature('Not India','tourism.attraction','foreign'),properties:{...feature('Not India','tourism.attraction','foreign').properties,country_code:'lk'}},
 ])});
 const result=await (await s.invoke()).json();
 assert.equal(result.status,'more');assert.equal(result.accepted,3);
 assert.deepEqual(s.calls.map(c=>c.name),['claim_geoapify_attraction_job','reserve_geoapify_credit','finish_geoapify_attraction_job']);
 const rows=s.calls.at(-1).args.p_rows;
 assert.deepEqual(rows.map(r=>r.category),['historic','museum','temple']);
 assert.equal(s.requests[0].searchParams.get('limit'),'20');
 assert.equal(s.requests[0].searchParams.get('filter'),'circle:76.64,12.3,12000');
});
test('each stage uses the appropriate category query; stage 2 completes',async()=>{
 for (const [stage,expected] of [[0,'tourism.sights'],[1,'entertainment.museum'],[2,'beach']]){
   const s=setup({claimed:{...job,stage}});
   assert.equal((await (await s.invoke()).json()).status,stage===2?'completed':'more');
   assert.ok(s.requests[0].searchParams.get('categories').split(',').includes(expected));
 }
});
test('daily budget exhausted: no provider request, failure persisted',async()=>{
 const s=setup({allowed:false});assert.equal((await s.invoke()).status,503);assert.equal(s.requests.length,0);
 assert.equal(s.calls.at(-1).args.p_error,'Daily budget exhausted');
});
test('missing secret does not reserve credits',async()=>{
 const s=setup({key:''});assert.equal((await s.invoke()).status,503);assert.equal(s.requests.length,0);assert.equal(s.calls.length,2);
 assert.equal(s.calls.at(-1).args.p_error,'Provider configuration missing');
});
test('provider errors and malformed HTTP 200 are not recorded as successful empty searches',async()=>{
 for(const [provider,message] of [[new Response('denied',{status:429}),'Provider HTTP 429'],[Response.json({error:'test'}),'Invalid provider response'],[response(Array.from({length:21},()=>feature('Temple','tourism.sights','x'))),'Invalid provider response']]){
   const s=setup({provider});assert.equal((await s.invoke()).status,503);assert.equal(s.calls.at(-1).args.p_error,message);
 }
});
test('failed lease write is surfaced, not reported as completed',async()=>{
 const s=setup({finish:false});assert.equal((await s.invoke()).status,500);
});

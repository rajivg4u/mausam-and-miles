// Mocked API tests, no Supabase/provider calls.
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import ts from 'typescript';
const source=readFileSync(new URL('../app/api/places/route.ts',import.meta.url),'utf8');
const code=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
const timingSource=readFileSync(new URL('../lib/server-timing.ts',import.meta.url),'utf8');
const timingCode=ts.transpileModule(timingSource,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
const timingExports={};
new Function('exports',timingCode)(timingExports);
const request={nextUrl:new URL('https://example.invalid/api/places?lat=16.30&lon=80.46&radius=10')};
function route(queueReply,legacyReply=null,denial=null){
 const calls=[];
 const exports={};
 const json=(body,options={})=>new Response(JSON.stringify(body),options);
 const require=name=>{
  if(name==='next/server')return {NextResponse:{json}};
  if(name==='@/lib/server-timing')return timingExports;
  if(name==='@/lib/supabase/require-user')return {requireApiUser:async scope=>{assert.equal(scope,'places');return denial;}};
  if(name==='@supabase/supabase-js')return {createClient:()=>({rpc:async(name,args)=>{
   calls.push({name,args});
   if(name==='enqueue_geoapify_attractions_with_progress')return queueReply;
   if(name==='enqueue_geoapify_attractions')return legacyReply;
   if(name==='nearby_attractions')return {data:[{id:1,name:'Park',category:'park',latitude:16.3,longitude:80.46,distance:1}],error:null};
   throw Error('Unexpected RPC');
  }})};
  throw Error('Unknown import '+name);
 };
 new Function('exports','require','process',code)(exports,require,{env:{NEXT_PUBLIC_SUPABASE_URL:'https://example.invalid',SUPABASE_SERVICE_ROLE_KEY:'mock'}});
 return {GET:exports.GET,calls};
}
for(const [done,status,percent] of [[0,'pending','0'],[1,'pending','33'],[2,'pending','67'],[3,'complete','100'],[2,'delayed','67']]){
 test(status+' '+done+' completed stages returns '+percent+'%',async()=>{
  const {GET,calls}=route({data:[{discovery_status:status,completed_stages:done,total_stages:3}],error:null});
  const res=await GET(request);
  assert.equal(res.status,200);
  assert.equal(res.headers.get('X-Attractions-Discovery'),status);
  assert.equal(res.headers.get('X-Attractions-Progress'),percent);
  assert.equal(res.headers.get('Cache-Control'),'private, no-store');
  assert.equal((await res.json())[0].name,'Park');
  assert.deepEqual(calls.map(c=>c.name),['enqueue_geoapify_attractions_with_progress','nearby_attractions']);
 });
}
test('unsupported or inconsistent stage data emits no percentage',async()=>{
 for(const row of [
  {discovery_status:'unsupported',completed_stages:null,total_stages:3},
  {discovery_status:'pending',completed_stages:3,total_stages:3},
  {discovery_status:'pending',completed_stages:1,total_stages:4},
 ]){
  const {GET}=route({data:[row],error:null});
  const res=await GET(request);
  assert.equal(res.headers.get('X-Attractions-Progress'),null);
 }
});
test('missing new RPC falls back to old enqueue with honest unknown progress',async()=>{
 const {GET,calls}=route({data:null,error:{code:'PGRST202'}},{data:'pending',error:null});
 const res=await GET(request);
 assert.equal(res.headers.get('X-Attractions-Discovery'),'pending');
 assert.equal(res.headers.get('X-Attractions-Progress'),null);
 assert.deepEqual(calls.map(c=>c.name),['enqueue_geoapify_attractions_with_progress','enqueue_geoapify_attractions','nearby_attractions']);
});
test('other enqueue errors preserve available cached attractions without retrying the old RPC',async()=>{
 const {GET,calls}=route({data:null,error:{code:'42501'}});
 const res=await GET(request);
 assert.equal(res.headers.get('X-Attractions-Discovery'),'delayed');
 assert.equal(res.headers.get('X-Attractions-Progress'),null);
 assert.equal((await res.json()).length,1);
 assert.equal(calls.length,2);
});
test('rate-limit response prevents both discovery and cache RPCs',async()=>{
 const denial=new Response('{}',{status:429});
 const {GET,calls}=route(null,null,denial);
 assert.equal(await GET(request),denial);
 assert.equal(calls.length,0);
});

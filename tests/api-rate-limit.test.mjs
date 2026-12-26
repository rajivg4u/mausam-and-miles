// Node unit tests; no live Supabase or provider calls.
// Run from project root: node --test tests/api-rate-limit.test.mjs
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';

const ID='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const json=(body,options={})=>new Response(JSON.stringify(body),{
  ...options,headers:{'Content-Type':'application/json',...options.headers},
});
function load(path, imports, env={}) {
  const source=readFileSync(new URL('../'+path,import.meta.url),'utf8');
  const {outputText}=ts.transpileModule(source,{compilerOptions:{
    target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,
  }});
  const exports={};
  const require=name=>{
    if(name==='server-only')return {};
    if(name==='next/server')return {NextResponse:{json}};
    if(name==='@/lib/hourly-weather')return load('lib/hourly-weather.ts',{},env);
    if(name==='@/lib/server-timing')return load('lib/server-timing.ts',{},env);
    if(name==='@/lib/journey-road-cache')return load('lib/journey-road-cache.ts',{},env);
    if(Object.hasOwn(imports,name))return imports[name];
    throw new Error('Unexpected import: '+name);
  };
  new Function('exports','require','process','fetch',outputText)(
    exports,require,{env},()=>{throw new Error('Unexpected network fetch');});
  return exports;
}
const env={NEXT_PUBLIC_SUPABASE_URL:'https://example.invalid',SUPABASE_SERVICE_ROLE_KEY:'mock-secret'};
function helper(reply,config=env) {
  const calls=[];
  const {checkApiRateLimit}=load('lib/api-rate-limit.ts',{
    '@supabase/supabase-js':{createClient:(url,key,options)=>({
      rpc:async(name,args)=>{
        calls.push({url,key,options,name,args});
        if(reply instanceof Error)throw reply;
        return reply;
      },
    })},
  },config);
  return {checkApiRateLimit,calls};
}
test('allowed RPC response uses the verified identity and fixed scope',async()=>{
  const {checkApiRateLimit,calls}=helper({data:[{allowed:true,retry_after_seconds:0}],error:null});
  assert.equal(await checkApiRateLimit(ID,'journey-route'),null);
  assert.equal(calls.length,1);
  assert.equal(calls[0].name,'consume_api_rate_limit');
  assert.deepEqual(calls[0].args,{p_user_id:ID,p_scope:'journey-route'});
  assert.equal(calls[0].options.auth.persistSession,false);
});
test('denial returns 429, Retry-After, private no-store, useful message',async()=>{
  const {checkApiRateLimit}=helper({data:[{allowed:false,retry_after_seconds:75}],error:null});
  const r=await checkApiRateLimit(ID,'contribution');
  assert.equal(r.status,429);assert.equal(r.headers.get('Retry-After'),'75');
  assert.equal(r.headers.get('Cache-Control'),'private, no-store');
  const body=await r.json();
  assert.equal(body.retryAfterSeconds,75);assert.match(body.error,/try again/);
});
test('unavailable limiter fails closed, never grants provider access',async()=>{
  for(const response of [
    {data:null,error:{code:'PGRST202'}}, {data:[],error:null},
    {data:[{allowed:'true',retry_after_seconds:0}],error:null},
    {data:[{allowed:true,retry_after_seconds:1}],error:null},
    {data:[{allowed:false,retry_after_seconds:0}],error:null},
    {data:[{allowed:false,retry_after_seconds:3601}],error:null},
    {data:[{allowed:false,retry_after_seconds:1.5}],error:null},
    new Error('database timeout'),
  ]){
    const {checkApiRateLimit}=helper(response);
    const r=await checkApiRateLimit(ID,'places');
    assert.equal(r.status,503);
    assert.equal(r.headers.get('Cache-Control'),'private, no-store');
    assert.doesNotMatch((await r.json()).error,/PGRST202|database timeout|mock-secret/);
  }
  const missing=helper(null,{});
  assert.equal((await missing.checkApiRateLimit(ID,'places')).status,503);
  assert.equal(missing.calls.length,0);
});
test('auth helper never consumes a quota for an unverified caller',async()=>{
  for(const authResult of [
    {data:{user:null},error:null},
    {data:{user:{id:ID}},error:new Error('bad token')},
    new Error('auth offline'),
  ]) {
    let used=false;
    const {requireApiUser}=load('lib/supabase/require-user.ts',{
      '@/lib/supabase/server':{createClient:async()=>({auth:{getUser:async()=>{
        if(authResult instanceof Error)throw authResult;
        return authResult;
      }}})},
      '@/lib/api-rate-limit':{checkApiRateLimit:async()=>{used=true;return null;}},
    });
    const r=await requireApiUser('weather');
    assert.equal(r.status,authResult instanceof Error?503:401);
    assert.equal(used,false);
  }
});
test('verified auth identity is used, and access denial reaches caller',async()=>{
  const denial=json({error:'limited'},{status:429});
  const {requireApiUser}=load('lib/supabase/require-user.ts',{
    '@/lib/supabase/server':{createClient:async()=>({auth:{getUser:async()=>({data:{user:{id:ID}},error:null})}})},
    '@/lib/api-rate-limit':{checkApiRateLimit:async(userId,scope)=>{
      assert.equal(userId,ID);assert.equal(scope,'weather');return denial;
    }},
  });
  assert.equal(await requireApiUser('weather'),denial);
});
test('all six shared-auth API handlers return rate denial before provider work',async()=>{
  for(const [path,scope,method] of [
    ['geocode','geocode','GET'],['reverse-geocode','reverse-geocode','GET'],
    ['weather','weather','GET'],['places','places','GET'],
    ['journey/route','journey-route','POST'],['journey/weather','journey-weather','POST'],
  ]){
    const blocked=json({error:'limited'},{status:429});
    const handler=load('app/api/'+path+'/route.ts',{
      '@/lib/supabase/require-user':{requireApiUser:async actual=>{
        assert.equal(actual,scope);return blocked;
      }},
      '@/lib/journey-schedule':{schedule:()=>{throw Error('Route scheduled despite denial');}},
      '@supabase/supabase-js':{createClient:()=>{throw Error('DB accessed despite denial');}},
    },env)[method];
    assert.equal(await handler({}),blocked,path);
  }
});
test('nearby and community handlers stop on limiter denial before data/provider access',async()=>{
  for(const [path,scope,method,url] of [
    ['recommendations/nearby','nearby-recommendations','GET','https://example.invalid/api/recommendations/nearby?lat=15.9&lon=80.47&category=breakfast'],
    ['recommendations','contribution','POST','https://example.invalid/api/recommendations'],
  ]){
    const denied=json({error:'limited'},{status:429});
    const handler=load('app/api/'+path+'/route.ts',{
      '@/lib/supabase/server':{createClient:async()=>({
        auth:{getUser:async()=>({data:{user:{id:ID}},error:null})},
        from:()=>{throw Error('Data access despite denial');},
      })},
      '@/lib/api-rate-limit':{checkApiRateLimit:async(userId,actual)=>{
        assert.equal(userId,ID);assert.equal(actual,scope);return denied;
      }},
      '@supabase/supabase-js':{createClient:()=>{throw Error('Admin DB despite denial');}},
    },env)[method];
    assert.equal(await handler({nextUrl:new URL(url),headers:new Headers({origin:'https://example.invalid'}),
      text:()=>{throw Error('Read contribution despite denial');}}),denied,path);
  }
});

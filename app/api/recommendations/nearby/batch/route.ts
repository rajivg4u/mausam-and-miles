import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { checkNearbyBatchRateLimit } from '@/lib/api-rate-limit';
import { createServerTiming } from '@/lib/server-timing';
import { createClient as adminClient } from '@supabase/supabase-js';
import { NEARBY_BATCH_SIZE, discoveryKey, isNearbyLookup, nearbyKey, type NearbyLookup, type NearbyCategory, type NearbyPlace } from '@/lib/nearby-batch-types';
export const runtime='nodejs';
export const maxDuration=30;
const reply=(body:object,status=200)=>NextResponse.json(body,{status,headers:{'Cache-Control':'private, no-store'}});
type Place=Omit<NearbyPlace,'distanceKm'>;
type PersonalRow={rating:number|null;categories:string[];community_places:{id:string;name:string;latitude:number;longitude:number}|{id:string;name:string;latitude:number;longitude:number}[]|null};
type CacheRow={cache_key:string;places:Place[];fetched_at:string|null;last_error:string|null};
function distance(a:number,b:number,c:number,d:number){const r=Math.PI/180;return 6371*2*Math.asin(Math.min(1,Math.sqrt(Math.sin((c-a)*r/2)**2+Math.cos(a*r)*Math.cos(c*r)*Math.sin((d-b)*r/2)**2)));}
function personalPlaces(rows:PersonalRow[],category:NearbyCategory):Place[]{
  const places:Place[]=[];
  for(const row of rows){
    if(!row.categories?.includes(category))continue;
    const raw=row.community_places,place=Array.isArray(raw)?raw[0]:raw;
    if(place)places.push({id:`personal:${place.id}`,name:place.name,latitude:Number(place.latitude),longitude:Number(place.longitude),kind:category,source:'Your recommendation',rating:row.rating??undefined});
  }
  return places;
}
function rank(q:NearbyLookup,personal:Place[],external:Place[]):NearbyPlace[]{
  const ranked=[...personal,...external].map(x=>({...x,distanceKm:distance(q.lat,q.lon,x.latitude,x.longitude)})).filter(x=>x.distanceKm<=15).sort((a,b)=>Number(b.source==='Your recommendation')-Number(a.source==='Your recommendation')||a.distanceKm-b.distanceKm);
  const places:NearbyPlace[]=[];
  for(const x of ranked){
    if(places.some(y=>y.name.trim().toLowerCase()===x.name.trim().toLowerCase()&&distance(y.latitude,y.longitude,x.latitude,x.longitude)<0.2))continue;
    places.push(x);if(places.length===3)break;
  }
  return places;
}
async function discover(keys:string[]):Promise<Map<string,{places:Place[];partial:boolean}>>{
  const results=new Map<string,{places:Place[];partial:boolean}>();
  if(!keys.length)return results;
  const secret=process.env.SUPABASE_SERVICE_ROLE_KEY,url=process.env.NEXT_PUBLIC_SUPABASE_URL;
  if(!secret||!url)return results;
  const db=adminClient(url,secret,{auth:{persistSession:false,autoRefreshToken:false}});
  const {data,error}=await db.from('nearby_discovery_cache').select('cache_key,places,fetched_at,last_error').in('cache_key',keys);
  if(error){console.error('Nearby batch cache read',error.code);return results;}
  const now=Date.now();
  for(const row of (data??[]) as CacheRow[]){
    if(!keys.includes(row.cache_key))continue;
    results.set(row.cache_key,{places:Array.isArray(row.places)?row.places:[],partial:!row.fetched_at||!!row.last_error||now-Date.parse(row.fetched_at)>=7*86400000});
  }
  const missing=keys.filter(key=>!results.has(key));
  if(missing.length){
    const {error:enqueueError}=await db.from('nearby_discovery_cache').upsert(missing.map(cache_key=>({cache_key})),{onConflict:'cache_key',ignoreDuplicates:true});
    if(enqueueError)console.error('Nearby batch enqueue',enqueueError.code);
  }
  return results;
}
export async function POST(request:NextRequest){
  const timing=createServerTiming();
  if(request.headers.get('origin')!==request.nextUrl.origin)return reply({error:'Invalid request origin.'},403);
  const {db,auth}=await timing.measure('auth',async()=>{
    const db=await createClient().catch(()=>null);
    return {db,auth:db?await db.auth.getUser().catch(()=>null):null};
  });
  if(!db||!auth)return reply({error:'Authentication unavailable'},503);
  const {data:{user},error}=auth;
  if(error||!user)return reply({error:'Authentication required'},401);
  let queries:NearbyLookup[];
  try{
    const raw=await request.text();
    if(raw.length>16000)return reply({error:'Request too large'},413);
    const body=JSON.parse(raw),items:unknown=body?.lookups;
    if(!Array.isArray(items)||items.length<1||items.length>NEARBY_BATCH_SIZE||!items.every(isNearbyLookup))return reply({error:'Invalid nearby lookups'},400);
    queries=[...new Map(items.map(q=>[nearbyKey(q),{lat:q.lat,lon:q.lon,category:q.category}])).values()];
  }catch{return reply({error:'Invalid nearby lookups'},400);}
  const denied=await timing.measure('quota',()=>checkNearbyBatchRateLimit(user.id,queries.length));
  if(denied)return denied;
  const categories=[...new Set(queries.map(q=>q.category))];
  // The session client enforces owner RLS. Never fetch personal data with service-role access.
  const {data:own,error:ownError,count}=await timing.measure('personal',()=>db.from('place_recommendations')
    .select('rating,categories,community_places(id,name,latitude,longitude)',{count:'exact'})
    .eq('user_id',user.id).overlaps('categories',categories));
  const personal=new Map<NearbyCategory,Place[]>();
  const incomplete=new Set<NearbyCategory>();
  if(ownError)categories.forEach(c=>incomplete.add(c));
  for(const category of categories)personal.set(category,personalPlaces((own??[]) as unknown as PersonalRow[],category));
  // Supabase may cap rows in a union query. Fall back to the old per-category read
  // only in this rare case, so batching cannot hide a category's personal results.
  if(!ownError&&typeof count==='number'&&count>(own?.length??0)){
    await timing.measure('personal',async()=>{
      for(const category of categories){
        const {data,error}=await db.from('place_recommendations').select('rating,categories,community_places(id,name,latitude,longitude)').eq('user_id',user.id).contains('categories',[category]);
        if(error){incomplete.add(category);continue;}
        personal.set(category,personalPlaces((data??[]) as unknown as PersonalRow[],category));
      }
    });
  }
  const needsExternal=queries.map(q=>(personal.get(q.category)??[]).filter(x=>distance(q.lat,q.lon,x.latitude,x.longitude)<=5).length<3);
  const keys=[...new Set(queries.filter((_,i)=>needsExternal[i]).map(discoveryKey))];
  let external=new Map<string,{places:Place[];partial:boolean}>();
  try{if(keys.length)external=await timing.measure('nearby',()=>discover(keys));}catch{/* Missing results remain partial; personal results are retained. */}
  const results=queries.map((q,i)=>{
    const hit=needsExternal[i]?external.get(discoveryKey(q)):undefined;
    return {key:nearbyKey(q),places:rank(q,personal.get(q.category)??[],hit?.places??[]),
      partial:incomplete.has(q.category)||(needsExternal[i]&&(!hit||hit.partial))};
  });
  return timing.finish(reply({results}));
}

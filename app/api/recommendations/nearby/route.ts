import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { checkApiRateLimit } from '@/lib/api-rate-limit';
import { createServerTiming } from '@/lib/server-timing';
import { createClient as adminClient } from '@supabase/supabase-js';
export const runtime='nodejs';
export const maxDuration=30;
type Place={id:string;name:string;latitude:number;longitude:number;kind:string;source:string;rating?:number};
const reply=(body:object,status=200)=>NextResponse.json(body,{status,headers:{'Cache-Control':'private, no-store'}});
function distance(a:number,b:number,c:number,d:number){const r=Math.PI/180;return 6371*2*Math.asin(Math.min(1,Math.sqrt(Math.sin((c-a)*r/2)**2+Math.cos(a*r)*Math.cos(c*r)*Math.sin((d-b)*r/2)**2)));}
async function discover(lat:number,lon:number,category:string):Promise<{places:Place[];partial:boolean}> {
 const key=`v2:${lat.toFixed(2)}:${lon.toFixed(2)}:${category}`;
 const secret=process.env.SUPABASE_SERVICE_ROLE_KEY;
 if(!secret)return {places:[],partial:true};
 const db=adminClient(process.env.NEXT_PUBLIC_SUPABASE_URL!,secret,{auth:{persistSession:false,autoRefreshToken:false}});
 // Read first: the existing worker already handles stale or pending rows.
 const {data:hit,error}=await db.from('nearby_discovery_cache').select('places,fetched_at,last_error').eq('cache_key',key).maybeSingle();
 if(error){console.error('Nearby cache read',error.code);return {places:[],partial:true};}
 if(hit)return {places:Array.isArray(hit.places)?hit.places:[],partial:!hit.fetched_at||!!hit.last_error||Date.now()-Date.parse(hit.fetched_at)>=7*86400000};
 // Only a previously unseen key needs an upsert; conflicts remain harmless.
 const {error:enqueueError}=await db.from('nearby_discovery_cache').upsert({cache_key:key},{onConflict:'cache_key',ignoreDuplicates:true});
 if(enqueueError)console.error('Nearby enqueue',enqueueError.code);
 return {places:[],partial:true};
}
export async function GET(request:NextRequest){
 const timing=createServerTiming();
 const {db,auth}=await timing.measure("auth",async()=>{
  const db=await createClient().catch(()=>null);
  return {db,auth:db?await db.auth.getUser().catch(()=>null):null};
 });
 if(!db)return reply({error:'Authentication unavailable'},503);
 if(!auth)return reply({error:'Authentication unavailable'},503);
 const {data:{user},error}=auth;if(error||!user)return reply({error:'Authentication required'},401);
 const p=request.nextUrl.searchParams;const lat=Number(p.get('lat')),lon=Number(p.get('lon')),category=p.get('category')??'';
 if(!p.get('lat')||!p.get('lon')||!Number.isFinite(lat)||!Number.isFinite(lon)||lat<6||lat>38||lon<68||lon>98||!['breakfast','lunch','dinner','tea_coffee','rest'].includes(category))return reply({error:'Invalid search location or category'},400);
 const denied=await timing.measure('quota',()=>checkApiRateLimit(user.id,'nearby-recommendations'));if(denied)return denied;
 const {data:own,error:ownError}=await timing.measure('personal',()=>db.from('place_recommendations').select('rating, community_places(id,name,latitude,longitude)').contains('categories',[category]));
 const personal:Place[]=[];for(const row of own??[]){const raw=row.community_places;const place=Array.isArray(raw)?raw[0]:raw;if(place)personal.push({id:`personal:${place.id}`,name:place.name,latitude:Number(place.latitude),longitude:Number(place.longitude),kind:category,source:'Your recommendation',rating:row.rating??undefined});}
 let external:Place[]=[];let unavailable=false;try{if(personal.filter(x=>distance(lat,lon,x.latitude,x.longitude)<=5).length<3){const result=await timing.measure('nearby',()=>discover(lat,lon,category));external=result.places;unavailable=result.partial;}}catch{unavailable=true;}
 const ranked=[...personal,...external].map(x=>({...x,distanceKm:distance(lat,lon,x.latitude,x.longitude)})).filter(x=>x.distanceKm<=15).sort((a,b)=>Number(b.source==='Your recommendation')-Number(a.source==='Your recommendation')||a.distanceKm-b.distanceKm);
 const places:typeof ranked=[];for(const x of ranked){if(places.some(y=>y.name.trim().toLowerCase()===x.name.trim().toLowerCase()&&distance(y.latitude,y.longitude,x.latitude,x.longitude)<0.2))continue;places.push(x);if(places.length===3)break;}
 return timing.finish(reply({places,partial:unavailable||!!ownError}));
}

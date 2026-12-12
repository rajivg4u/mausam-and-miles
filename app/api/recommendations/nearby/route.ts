import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
export const runtime='nodejs';
type Place={id:string;name:string;latitude:number;longitude:number;kind:string;source:string;rating?:number};
const cache=new Map<string,{expires:number;places:Place[]}>();
const pending=new Map<string,Promise<Place[]>>();
const limits=new Map<string,{until:number;count:number}>();
const reply=(body:object,status=200)=>NextResponse.json(body,{status,headers:{'Cache-Control':'private, no-store'}});
function distance(a:number,b:number,c:number,d:number){const r=Math.PI/180;return 6371*2*Math.asin(Math.min(1,Math.sqrt(Math.sin((c-a)*r/2)**2+Math.cos(a*r)*Math.cos(c*r)*Math.sin((d-b)*r/2)**2)));}
async function discover(lat:number,lon:number,rest:boolean){
 const key=`${lat.toFixed(2)}:${lon.toFixed(2)}:${rest}`;
 const hit=cache.get(key);if(hit&&hit.expires>Date.now())return hit.places;
 const existing=pending.get(key);if(existing)return existing;
 if(pending.size>=2)throw new Error('busy');
 const work=(async()=>{const a=Number(lat.toFixed(2)),b=Number(lon.toFixed(2));
 const query=`[out:json][timeout:15];(nwr(around:6500,${a},${b})["amenity"~"^(restaurant|cafe|fast_food|food_court)$"]["name"];${rest?`nwr(around:6500,${a},${b})["highway"~"^(rest_area|services)$"]["name"];`:''});out center 150;`;
 const res=await fetch('https://overpass-api.de/api/interpreter',{method:'POST',body:new URLSearchParams({data:query}),signal:AbortSignal.timeout(20000),cache:'no-store'});
 if(!res.ok)throw new Error('provider');const data=await res.json();if(!Array.isArray(data.elements)||data.remark)throw new Error('incomplete');
 const places:Place[]=data.elements.flatMap((e:{id:number;type:string;lat?:number;lon?:number;center?:{lat:number;lon:number};tags?:Record<string,string>})=>{const latitude=e.lat??e.center?.lat,longitude=e.lon??e.center?.lon,name=e.tags?.name;if(typeof latitude!=='number'||typeof longitude!=='number'||!Number.isFinite(latitude)||!Number.isFinite(longitude)||!name)return [];return [{id:`osm:${e.type}:${e.id}`,name,latitude,longitude,kind:e.tags?.amenity??e.tags?.highway??'place',source:'OpenStreetMap'}];});
 if(cache.size>=200)cache.delete(cache.keys().next().value!);cache.set(key,{expires:Date.now()+3600000,places});return places;})();
 pending.set(key,work);try{return await work;}finally{pending.delete(key);}
}
export async function GET(request:NextRequest){
 const db=await createClient();const {data:{user},error}=await db.auth.getUser();if(error||!user)return reply({error:'Authentication required'},401);
 const p=request.nextUrl.searchParams;const lat=Number(p.get('lat')),lon=Number(p.get('lon')),category=p.get('category')??'';
 if(!p.get('lat')||!p.get('lon')||!Number.isFinite(lat)||!Number.isFinite(lon)||lat<6||lat>38||lon<68||lon>98||!['breakfast','lunch','dinner','tea_coffee','rest'].includes(category))return reply({error:'Invalid search location or category'},400);
 const now=Date.now();for(const [k,v] of limits)if(v.until<=now)limits.delete(k);const limit=limits.get(user.id)??{until:now+60000,count:0};if(limit.count>=20)return reply({error:'Too many searches. Try again shortly.'},429);limit.count++;limits.set(user.id,limit);
 const {data:own,error:ownError}=await db.from('place_recommendations').select('rating, community_places(id,name,latitude,longitude)').contains('categories',[category]);
 const personal:Place[]=[];for(const row of own??[]){const raw=row.community_places;const place=Array.isArray(raw)?raw[0]:raw;if(place)personal.push({id:`personal:${place.id}`,name:place.name,latitude:Number(place.latitude),longitude:Number(place.longitude),kind:category,source:'Your recommendation',rating:row.rating});}
 let external:Place[]=[];let unavailable=false;try{external=await discover(lat,lon,category==='rest');}catch{unavailable=true;}
 const ranked=[...personal,...external].map(x=>({...x,distanceKm:distance(lat,lon,x.latitude,x.longitude)})).filter(x=>x.distanceKm<=5).sort((a,b)=>Number(b.source==='Your recommendation')-Number(a.source==='Your recommendation')||a.distanceKm-b.distanceKm);
 const places:typeof ranked=[];for(const x of ranked){if(places.some(y=>y.name.trim().toLowerCase()===x.name.trim().toLowerCase()&&distance(y.latitude,y.longitude,x.latitude,x.longitude)<0.2))continue;places.push(x);if(places.length===3)break;}
 return reply({places,partial:unavailable||!!ownError});
}

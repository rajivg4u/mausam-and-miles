import { createClient } from 'npm:@supabase/supabase-js@2';

// Separate queries stop dense heritage areas crowding out museums or nature.
const GROUPS = [
  ['tourism.sights', 'heritage.unesco', 'tourism.attraction'],
  ['entertainment.museum', 'entertainment.culture.gallery', 'entertainment.planetarium', 'entertainment.aquarium', 'entertainment.zoo', 'entertainment.theme_park', 'entertainment.water_park', 'leisure.park'],
  ['beach', 'tourism.attraction.viewpoint', 'natural.mountain.peak', 'natural.mountain.cave_entrance', 'natural.protected_area', 'national_park', 'natural.water.hot_spring'],
];
type Candidate = {source_id:string;name:string;category:string;latitude:number;longitude:number};
const generic = /^(gate building|entrance|exit|park|garden|temple|church|mosque|museum|viewpoint|statue|monument|memorial|attraction|unnamed|unknown)$/i;
const excluded = /\b(assembly constituency|railway station|bus stop|police station|school|college|university|hospital|residential apartment)\b/i;
function classify(name:string,categories:string[]):string|null {
  const has=(value:string)=>categories.some(c=>c===value||c.startsWith(value+'.'));
  if(generic.test(name)||(!has('heritage.unesco')&&excluded.test(name)))return null;
  if(has('entertainment.museum')||has('entertainment.culture.gallery')||has('entertainment.planetarium'))return 'museum';
  if(has('entertainment.zoo'))return 'zoo';
  if(has('entertainment.theme_park')||has('entertainment.water_park'))return 'theme_park';
  if(has('beach'))return 'beach';
  if(has('tourism.attraction.viewpoint'))return 'viewpoint';
  if(has('tourism.sights.place_of_worship.temple')||has('religion.place_of_worship.hinduism')||
    (has('tourism.sights.place_of_worship')&&/\b(temple|mandir|kovil)\b/i.test(name)))return 'temple';
  if(has('tourism.sights.place_of_worship')||has('tourism.sights.monastery'))return 'religious';
  if(has('tourism.sights.memorial')||has('tourism.attraction.artwork.statue'))return 'monument';
  if(has('heritage.unesco')||has('tourism.sights.castle')||has('tourism.sights.fort')||
     has('tourism.sights.archaeological_site')||has('tourism.sights.ruines')||has('building.historic'))return 'historic';
  if(has('leisure.park')||has('national_park'))return 'park';
  if(has('natural.mountain.peak')||has('natural.mountain.cave_entrance')||
    has('natural.protected_area')||has('natural.water.hot_spring'))return 'nature';
  if(has('tourism.sights.building')&&!/\b(palace|fort|heritage|historic|mahal|haveli)\b/i.test(name))return null;
  if(has('tourism.sights')||has('tourism.attraction')||has('entertainment.aquarium'))return 'attraction';
  return null;
}
function distanceKm(a:number,b:number,c:number,d:number){
  const rad=Math.PI/180;
  return 6371*2*Math.asin(Math.min(1,Math.sqrt(Math.sin((c-a)*rad/2)**2+
    Math.cos(a*rad)*Math.cos(c*rad)*Math.sin((d-b)*rad/2)**2)));
}
function normalize(body:unknown,lat:number,lon:number,radius:number):Candidate[]{
  if(!body||typeof body!=='object'||!('features' in body)||!Array.isArray(body.features)||body.features.length>20)
    throw Error('Invalid provider response');
  const result=new Map<string,Candidate>();
  for(const feature of body.features){
    const p=feature?.properties;
    if(!p||typeof p.name!=='string'||typeof p.place_id!=='string')continue;
    const name=p.name.trim(),id=p.place_id.trim();
    if(!name||name.length>200||!id||id.length>512)continue;
    if(typeof p.country_code==='string'&&p.country_code.toLowerCase()!=='in')continue;
    const latitude=p.lat??feature.geometry?.coordinates?.[1],longitude=p.lon??feature.geometry?.coordinates?.[0];
    if(typeof latitude!=='number'||typeof longitude!=='number'||!Number.isFinite(latitude)||!Number.isFinite(longitude)||
      Math.abs(latitude)>90||Math.abs(longitude)>180||distanceKm(lat,lon,latitude,longitude)>radius)continue;
    const category=classify(name,Array.isArray(p.categories)?p.categories.filter((c:unknown):c is string=>typeof c==='string'):[]);
    if(!category||result.has(id))continue;
    result.set(id,{source_id:id,name,category,latitude,longitude});
  }
  return [...result.values()];
}

Deno.serve(async req=>{
  const secret=Deno.env.get('ATTRACTIONS_WORKER_TOKEN');
  if(req.method!=='POST'||!secret||req.headers.get('x-worker-token')!==secret)
    return new Response('Unauthorized',{status:401});
  const db=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false,autoRefreshToken:false}});
  const {data,error}=await db.rpc('claim_geoapify_attraction_job');
  if(error)return Response.json({error:'Unable to claim attraction job'},{status:500});
  const job=data?.[0];if(!job)return Response.json({status:'idle'});
  const args={p_y:job.tile_y,p_x:job.tile_x,p_radius_km:job.radius_km,p_token:job.lease_token};
  let rows:Candidate[]=[];
  let failure:string|null=null;
  try{
    const key=Deno.env.get('GEOAPIFY_API_KEY');
    if(!key)throw Error('Provider configuration missing');
    const lat=job.tile_y/50,lon=job.tile_x/50,radius=job.radius_km+2;
    if(!GROUPS[job.stage]||!Number.isFinite(lat)||!Number.isFinite(lon)||![7,12,22,32].includes(radius))
      throw Error('Invalid discovery job');
    const {data:allowed,error:budgetError}=await db.rpc('reserve_geoapify_credit');
    if(budgetError)throw Error('Budget reservation failed');
    if(allowed!==true)throw Error('Daily budget exhausted');
    const params=new URLSearchParams({categories:GROUPS[job.stage].join(','),filter:`circle:${lon},${lat},${radius*1000}`,bias:`proximity:${lon},${lat}`,limit:'20',apiKey:key});
    let response:Response;
    try{response=await fetch('https://api.geoapify.com/v2/places?'+params,{signal:AbortSignal.timeout(12000)});}
    catch{throw Error('Provider network failure');}
    if(!response.ok)throw Error('Provider HTTP '+response.status);
    let body:unknown;
    try{body=await response.json();}catch{throw Error('Invalid provider response');}
    rows=normalize(body,lat,lon,radius);
  }catch(e){failure=e instanceof Error?e.message:'Provider failure';}
  // Never log the request URL, API key or provider response.
  const result=await db.rpc('finish_geoapify_attraction_job',{...args,p_rows:rows,p_error:failure});
  if(result.error||result.data!==true)return Response.json({error:'Attraction job write failed or lease expired'},{status:500});
  return Response.json({status:failure?'delayed':job.stage===2?'completed':'more',stage:job.stage,accepted:rows.length,remark:failure},{status:failure?503:200});
});

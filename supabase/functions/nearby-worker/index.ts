import {createClient} from 'npm:@supabase/supabase-js@2';
Deno.serve(async req=>{
 const secret=Deno.env.get('ATTRACTIONS_WORKER_TOKEN');
 if(req.method!=='POST'||!secret||req.headers.get('x-worker-token')!==secret)return new Response('Unauthorized',{status:401});
 const db=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false,autoRefreshToken:false}});
 const token=crypto.randomUUID();
 const {data,error}=await db.rpc('claim_nearby_job',{p_token:token});
 if(error)return Response.json({error:error.message},{status:500});
 const job=data?.[0];if(!job)return Response.json({status:'idle'});
 let remark:string|null=null;let places=Array.isArray(job.places)?job.places:[];
 try{
  const [,a,b,rest]=job.cache_key.split(':');const lat=Number(a),lon=Number(b);
  if(!Number.isFinite(lat)||!Number.isFinite(lon)||lat<6||lat>38||lon<68||lon>98)throw Error('Invalid tile');
  const query=`[out:json][timeout:20];(nwr(around:6000,${lat},${lon})["amenity"~"^(restaurant|cafe|fast_food|food_court)$"]["name"];${rest==='true'?`nwr(around:6000,${lat},${lon})["highway"~"^(rest_area|services)$"]["name"];`:''});out center;`;
  const res=await fetch('https://overpass-api.de/api/interpreter',{method:'POST',body:new URLSearchParams({data:query}),signal:AbortSignal.timeout(25000)});
  if(!res.ok)throw Error(`Provider HTTP ${res.status}`);
  const body=await res.json();remark=body.remark?String(body.remark).slice(0,1000):null;
  if(!Array.isArray(body.elements))throw Error(remark??'Missing elements');
  const unique=new Map<string,unknown>();
  if(remark)for(const p of places)unique.set(p.id,p);
  for(const e of body.elements){const latitude=e.lat??e.center?.lat,longitude=e.lon??e.center?.lon,name=e.tags?.name;if(!Number.isFinite(latitude)||!Number.isFinite(longitude)||typeof name!=='string'||!name.trim())continue;const id=`osm:${e.type}:${e.id}`;unique.set(id,{id,name,latitude,longitude,kind:e.tags?.amenity??e.tags?.highway??'place',source:'OpenStreetMap'});}
  places=[...unique.values()];
 }catch(e){remark=e instanceof Error?e.message:String(e);}
 const now=Date.now();const delay=Math.min(3600,60*2**Math.min(job.attempts,6));
 const {data:written,error:writeError}=await db.from('nearby_discovery_cache').update({places,last_error:remark,lease_token:null,retry_after:new Date(now+(remark?delay:60)*1000).toISOString(),...(remark?{}:{fetched_at:new Date(now).toISOString(),attempts:0})}).eq('cache_key',job.cache_key).eq('lease_token',token).select('cache_key');
 if(writeError||!written?.length)return Response.json({error:writeError?.message??'Lease expired'},{status:500});
 if(remark)console.warn('Nearby provider',remark);
 return Response.json({status:remark?'partial':'complete',count:places.length,remark});
});

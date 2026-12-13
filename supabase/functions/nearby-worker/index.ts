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
  const [,a,b,category]=job.cache_key.split(':');const lat=Number(a),lon=Number(b);
  if(!Number.isFinite(lat)||!Number.isFinite(lon)||lat<6||lat>38||lon<68||lon>98)throw Error('Invalid tile');
  const key=Deno.env.get('GEOAPIFY_API_KEY');if(!key)throw Error('Provider configuration missing');
  const categories=category==='tea_coffee'||category==='rest'?'catering.cafe,catering.restaurant,catering.fast_food':'catering.restaurant,catering.cafe,catering.fast_food';
  const unique=new Map<string,{id:string;name:string;latitude:number;longitude:number;kind:string;source:string}>();
  for(const radius of [6000,11000,16000]){
   const {data:allowed,error:budgetError}=await db.rpc('reserve_geoapify_credit');
   if(budgetError)throw Error('Budget reservation failed');if(!allowed)throw Error('Daily budget exhausted');
   const params=new URLSearchParams({categories,filter:`circle:${lon},${lat},${radius}`,bias:`proximity:${lon},${lat}`,limit:'20',apiKey:key});
   let res:Response;try{res=await fetch(`https://api.geoapify.com/v2/places?${params}`,{signal:AbortSignal.timeout(12000)});}catch{throw Error('Provider network failure');}
   if(!res.ok)throw Error(`Provider HTTP ${res.status}`);
   const body=await res.json();if(!Array.isArray(body.features))throw Error('Invalid provider response');
   for(const f of body.features){const p=f.properties??{},name=p.name,latitude=p.lat??f.geometry?.coordinates?.[1],longitude=p.lon??f.geometry?.coordinates?.[0];if(typeof name!=='string'||!name.trim()||!Number.isFinite(latitude)||!Number.isFinite(longitude)||!p.place_id)continue;
    const kind=(p.categories??[]).includes('catering.restaurant')?'restaurant':(p.categories??[]).includes('catering.cafe')?'cafe':'fast_food';
    if(!['rest','tea_coffee'].includes(category)&&kind==='fast_food')continue;
    const id=`geoapify:${p.place_id}`;if([...unique.values()].some(x=>x.name.trim().toLowerCase()===name.trim().toLowerCase()&&Math.hypot(x.latitude-latitude,x.longitude-longitude)<0.0015))continue;
    unique.set(id,{id,name,latitude,longitude,kind,source:'Geoapify'});
   }
   if(unique.size)places=[...unique.values()];
   if(unique.size>=3)break;
  }
  places=[...unique.values()];
 }catch(e){remark=e instanceof Error?e.message:String(e);}
 const now=Date.now();const delay=remark&&/HTTP (401|403|429)|configuration missing|budget exhausted/.test(remark)?86400:Math.min(3600,60*2**Math.min(job.attempts,6));
 const {data:written,error:writeError}=await db.from('nearby_discovery_cache').update({places,last_error:remark,lease_token:null,retry_after:new Date(now+(remark?delay:60)*1000).toISOString(),...(remark?{}:{fetched_at:new Date(now).toISOString(),attempts:0})}).eq('cache_key',job.cache_key).eq('lease_token',token).select('cache_key');
 if(writeError||!written?.length)return Response.json({error:writeError?.message??'Lease expired'},{status:500});
 if(remark)console.warn('Nearby provider',remark);
 return Response.json({status:remark?'partial':'complete',count:places.length,remark});
});

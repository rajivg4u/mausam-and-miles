import { NextResponse } from 'next/server';
import { requireApiUser } from '@/lib/supabase/require-user';
import type { JourneyCheckpoint } from '@/lib/journey-types';
import type { Forecast, WeatherSample } from '@/lib/journey-weather';
const headers={'Cache-Control':'private, no-store'};
const fields=['weather_code','temperature_2m','precipitation_probability','precipitation','wind_speed_10m','visibility','is_day'];
type Hourly=Record<string,(number|null)[]>;
const cache=new Map<string,{expires:number;hourly:Hourly}>();
const key=(p:number[])=>p.map(x=>x.toFixed(4)).join(',');
export async function POST(request:Request){
  const denied=await requireApiUser("journey-weather");if(denied)return denied;
  let points:JourneyCheckpoint[];
  try{const raw=await request.text();if(raw.length>150000)throw Error();points=JSON.parse(raw).checkpoints;
    if(!Array.isArray(points)||points.length>600||points.some(p=>!p||!Array.isArray(p.point)||p.point.length!==2||!p.point.every(Number.isFinite)||Math.abs(p.point[0])>90||Math.abs(p.point[1])>180||typeof p.arrival!=='string'||!Number.isFinite(Date.parse(p.arrival))||!Number.isFinite(p.distanceKm)))throw Error();
  }catch{return NextResponse.json({error:'Invalid weather checkpoints (maximum 600).'}, {status:400,headers});}
  const now=Date.now(), today=Math.floor(now/86400000)*86400000;
  const eligible=(p:JourneyCheckpoint)=>Date.parse(p.arrival)>=today&&Date.parse(p.arrival)<today+16*86400000;
  const locations=[...new Set(points.filter(eligible).map(p=>key(p.point)))];
  const data=new Map<string,Hourly>();let partial=false;
  const missing=locations.filter(k=>{const c=cache.get(k);if(c&&c.expires>now){data.set(k,c.hourly);return false;}return true;});
  for(let i=0;i<missing.length;i+=40){
    const batch=missing.slice(i,i+40),coords=batch.map(k=>k.split(','));
    const url=new URL('https://api.open-meteo.com/v1/forecast');
    url.search=new URLSearchParams({latitude:coords.map(p=>p[0]).join(','),longitude:coords.map(p=>p[1]).join(','),hourly:fields.join(','),timezone:'GMT',timeformat:'unixtime',forecast_days:'16'}).toString();
    try{const r=await fetch(url,{signal:AbortSignal.timeout(10000),cache:'no-store'});if(!r.ok)throw Error();const raw=await r.json();const rows=Array.isArray(raw)?raw:[raw];if(rows.length!==batch.length)throw Error();
      rows.forEach((row,j)=>{if(!Array.isArray(row.hourly?.time)){partial=true;return;}data.set(batch[j],row.hourly);if(cache.size>=500)cache.delete(cache.keys().next().value!);cache.set(batch[j],{expires:now+900000,hourly:row.hourly});});
    }catch{partial=true;break;}
  }
  const samples:WeatherSample[]=points.map(p=>{let forecast:Forecast|null=null;const h=eligible(p)?data.get(key(p.point)):undefined;
    if(h){const index=h.time.indexOf(Math.floor(Date.parse(p.arrival)/3600000)*3600);const get=(f:string)=>{const v=h[f]?.[index];return typeof v==='number'&&Number.isFinite(v)?v:null;};const code=get('weather_code');if(code!==null)forecast={code,temperature:get('temperature_2m'),rain:get('precipitation_probability'),precipitation:get('precipitation'),wind:get('wind_speed_10m'),visibility:get('visibility'),isDay:get('is_day')===1};}
    return {...p,forecast,reason:forecast?undefined:eligible(p)?"provider":"horizon"};});
  return NextResponse.json({samples,partial},{headers});
}

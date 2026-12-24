import { NextResponse } from 'next/server';
import { requireApiUser } from '@/lib/supabase/require-user';
import { createServerTiming } from '@/lib/server-timing';
import type { JourneyCheckpoint } from '@/lib/journey-types';
import type { Forecast, WeatherSample, WeatherIssue } from '@/lib/journey-weather';
const headers={'Cache-Control':'private, no-store'};
const fields=['weather_code','temperature_2m','precipitation_probability','precipitation','wind_speed_10m','visibility','is_day'];
type Hourly=Record<string,(number|null)[]>;
const cache=new Map<string,{expires:number;hourly:Hourly}>();
const key=(p:number[])=>p.map(x=>x.toFixed(4)).join(',');
const hour=(arrival:string)=>Math.floor(Date.parse(arrival)/3600000)*3600;
function forecastAt(h:Hourly|undefined,t:number):Forecast|null{
  if(!h||!Array.isArray(h.time)||!Array.isArray(h.weather_code))return null;
  const index=h.time.indexOf(t);
  if(index<0)return null;
  const get=(f:string)=>{const v=h[f]?.[index];return typeof v==='number'&&Number.isFinite(v)?v:null;};
  const code=get('weather_code');
  if(code===null)return null;
  return {code,temperature:get('temperature_2m'),rain:get('precipitation_probability'),precipitation:get('precipitation'),wind:get('wind_speed_10m'),visibility:get('visibility'),isDay:get('is_day')===1};
}
export async function POST(request:Request){
  const timing=createServerTiming();
  const denied=await requireApiUser("journey-weather",timing);if(denied)return denied;
  let points:JourneyCheckpoint[];
  try{const raw=await request.text();if(raw.length>150000)throw Error();points=JSON.parse(raw).checkpoints;
    if(!Array.isArray(points)||points.length>600||points.some(p=>!p||!Array.isArray(p.point)||p.point.length!==2||!p.point.every(Number.isFinite)||Math.abs(p.point[0])>90||Math.abs(p.point[1])>180||typeof p.arrival!=='string'||!Number.isFinite(Date.parse(p.arrival))||!Number.isFinite(p.distanceKm)))throw Error();
  }catch{return timing.finish(NextResponse.json({error:'Invalid weather checkpoints (maximum 600).'}, {status:400,headers}));}
  const now=Date.now(), today=Math.floor(now/86400000)*86400000;
  const eligible=(p:JourneyCheckpoint)=>Date.parse(p.arrival)>=today&&Date.parse(p.arrival)<today+16*86400000;
  const hours=new Map<string,Set<number>>();
  for(const p of points.filter(eligible)){const k=key(p.point);if(!hours.has(k))hours.set(k,new Set());hours.get(k)!.add(hour(p.arrival));}
  const data=new Map<string,Hourly>(),cached=new Map<string,Hourly>();
  let issue:WeatherIssue|undefined;
  // A cache hit must actually contain the requested hour and a real weather code.
  // Keep still-valid cached hours as fallback if the attempted repair fails.
  const missing=[...hours.keys()].filter(k=>{
    const c=cache.get(k);
    if(c&&c.expires>now){
      cached.set(k,c.hourly);
      if([...hours.get(k)!].every(t=>forecastAt(c.hourly,t)!==null))return false;
    }
    return true;
  });
  await timing.measure("forecast",async()=>{
    for(let i=0;i<missing.length;i+=40){
      const batch=missing.slice(i,i+40),coords=batch.map(k=>k.split(','));
      const url=new URL('https://api.open-meteo.com/v1/forecast');
      url.search=new URLSearchParams({latitude:coords.map(p=>p[0]).join(','),longitude:coords.map(p=>p[1]).join(','),hourly:fields.join(','),timezone:'GMT',timeformat:'unixtime',forecast_days:'16'}).toString();
      try{
        const r=await fetch(url,{signal:AbortSignal.timeout(10000),cache:'no-store'});
        if(!r.ok){
          issue=r.status===429?'rate_limited':r.status===408||r.status>=500?'transient':'unavailable';
          console.warn('Journey weather provider HTTP status',r.status);
          break;
        }
        const raw=await r.json(),rows=Array.isArray(raw)?raw:[raw];
        if(rows.length!==batch.length){issue='transient';console.warn('Journey weather provider row count mismatch');break;}
        rows.forEach((row,j)=>{
          const h=row?.hourly as Hourly|undefined,k=batch[j];
          if(!h||!Array.isArray(h.time)||!Array.isArray(h.weather_code)){issue='transient';return;}
          data.set(k,h);
          // Do not let a missing requested hour poison the 15-minute cache.
          if(![...hours.get(k)!].every(t=>forecastAt(h,t)!==null)){issue='transient';return;}
          if(cache.size>=500&&!cache.has(k))cache.delete(cache.keys().next().value!);
          cache.set(k,{expires:now+900000,hourly:h});
        });
      }catch{issue='transient';console.warn('Journey weather provider transport or decode failure');break;}
    }
  });
  const samples:WeatherSample[]=points.map(p=>{
    const inWindow=eligible(p),k=key(p.point),t=hour(p.arrival);
    const forecast=inWindow?(forecastAt(data.get(k),t)??forecastAt(cached.get(k),t)):null;
    return {...p,forecast,reason:forecast?undefined:inWindow?'provider':'horizon'};
  });
  const partial=samples.some(s=>s.reason==='provider');
  return timing.finish(NextResponse.json({samples,partial,...(partial?{issue:issue??'transient'}:{})},{headers}));
}

import { NextResponse } from 'next/server';
import { requireApiUser } from '@/lib/supabase/require-user';
import { schedule, type RoadLeg } from '@/lib/journey-schedule';
import type { City } from '@/lib/types';
import type { JourneyDraft, JourneyStop, RoutePoint } from '@/lib/journey-types';
const headers={'Cache-Control':'private, no-store'};
const fail=(error:string,status:number)=>NextResponse.json({error},{status,headers});
function validCity(c:City|null|undefined):c is City {return !!c&&typeof c.name==='string'&&c.name.length>0&&c.name.length<=200&&c.country==='India'&&Number.isFinite(c.latitude)&&Math.abs(c.latitude)<=90&&Number.isFinite(c.longitude)&&Math.abs(c.longitude)<=180;}
function date(s:string){if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s))return NaN;return Date.parse(s+'+05:30');}
export async function POST(request:Request){
  const denied=await requireApiUser("journey-route");if(denied)return denied;
  const key=process.env.ORS_API_KEY;if(!key)return fail('Routing service is not configured.',503);
  let d:JourneyDraft;
  try{const raw=await request.text();if(raw.length>30000)return fail('Journey request too large.',413);d=JSON.parse(raw);}catch{return fail('Invalid journey request.',400);}
  if(!d||!validCity(d.origin)||!validCity(d.destination)||!Array.isArray(d.stops)||d.stops.length>20||!['car','motorcycle'].includes(d.transport)||!['smart','standard','detailed'].includes(d.forecast)||typeof d.avoidTolls!=='boolean'||!Number.isFinite(date(d.departure))||date(d.departure)<Date.now()-60000)return fail('Select valid Indian locations and a future departure.',400);
  if(!Array.isArray(d.returnStops)||d.returnStops.length>20||(d.returnDeparture===null?(d.returnMode!==null||d.returnStops.length!==0):(!["direct","reverse","custom"].includes(d.returnMode??"")||(d.returnMode==="direct"?d.returnStops.length!==0:d.returnStops.length===0))))return fail("Choose a valid return stop preference.",400);
  if([...d.stops,...d.returnStops].some(s=>!s||!validCity(s.location)||!['break','food','sightseeing','overnight','fuel','charging'].includes(s.purpose)||(s.purpose==='overnight'?(!Number.isInteger(s.nights)||s.nights<1||s.nights>7||typeof s.resumeTime!=='string'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(s.resumeTime)):(!Number.isInteger(s.durationMinutes)||s.durationMinutes<5||s.durationMinutes>10080))))return fail('Select a location and valid duration or overnight departure time for every stop. Automatic stop suggestions are not available yet.',400);
  if(d.returnDeparture!==null&&(!Number.isFinite(date(d.returnDeparture))||date(d.returnDeparture)<=date(d.departure)))return fail('Choose a valid return departure.',400);
  async function route(cities:City[],stops:JourneyStop[],start:number){
    const coordinates=cities.map(c=>[c.longitude,c.latitude]);
    if(coordinates.some((p,i)=>i>0&&p[0]===coordinates[i-1][0]&&p[1]===coordinates[i-1][1]))throw new Error('Duplicate consecutive locations');
    const response=await fetch('https://api.heigit.org/openrouteservice/v2/directions/driving-car/geojson',{method:'POST',headers:{Authorization:key!, 'Content-Type':'application/json'},body:JSON.stringify({coordinates,instructions:true,...(d.avoidTolls?{options:{avoid_features:['tollways']}}:{})}),cache:'no-store',signal:AbortSignal.timeout(25000)});
    if(!response.ok)throw new Error(response.status===429?'Routing quota reached. Try again later.':'Routing provider could not calculate this route.');
    const data=await response.json(), feature=data.features?.[0], coords=feature?.geometry?.coordinates, segments=feature?.properties?.segments, indices=feature?.properties?.way_points;
    if(!Array.isArray(coords)||!Array.isArray(segments)||!Array.isArray(indices)||segments.length!==cities.length-1||indices.length!==cities.length)throw new Error('Incomplete route returned.');
    const legs:RoadLeg[]=segments.map((s:{distance:number;duration:number},i:number)=>{
      const geometry:RoutePoint[]=coords.slice(indices[i],indices[i+1]+1).map((p:number[])=>[p[1],p[0]]);
      if(geometry.length<2||!Number.isFinite(s.distance)||s.distance<=0||!Number.isFinite(s.duration)||s.duration<0||geometry.some(p=>!Number.isFinite(p[0])||!Number.isFinite(p[1])))throw new Error('Invalid route geometry.');
      return {geometry,metres:s.distance,seconds:s.duration,name:cities[i+1].name,breakMinutes:stops[i]?.purpose==='overnight'?0:stops[i]?.durationMinutes??0,...(stops[i]?.purpose==='overnight'?{overnight:{nights:stops[i].nights,resumeTime:stops[i].resumeTime}}:{})};
    });
    const result=schedule(legs,new Date(start).toISOString(),d.forecast==='standard'?50:25);
    result.originName=cities[0].name;
    result.stops.forEach((stop,i)=>{stop.purpose=stops[i]?.purpose;});
    if(d.forecast!=='smart')return result;
    const mandatory=new Set(result.stops.flatMap(s=>[`${s.distanceKm}@${s.arrival}`,`${s.distanceKm}@${s.departure}`]));
    const baseline=result.checkpoints.filter(c=>c.distanceKm%50===0||mandatory.has(`${c.distanceKm}@${c.arrival}`));
    const retained=new Set(baseline);
    return {...result,checkpoints:baseline,adaptiveCandidates:result.checkpoints.filter(c=>!retained.has(c))};
  }
  try{
    const outbound=await route([d.origin,...d.stops.map(s=>s.location!),d.destination],d.stops,date(d.departure));
    if(d.returnDeparture&&date(d.returnDeparture)<Date.parse(outbound.arrival))return fail('Return departure must be after estimated destination arrival.',400);
    const inbound=d.returnDeparture?await route([d.destination,...d.returnStops.map(s=>s.location!),d.origin],d.returnStops,date(d.returnDeparture)):null;
    const notices=['Driving estimates do not include live traffic. Checkpoint times are interpolated within each road leg.'];
    if(d.forecast==='smart')notices.push('Smart Forecast samples every 50 km and adds 25 km checkpoints where sampled weather changes or hazards warrant refinement. Localized conditions may be missed.');
    if(d.transport==='motorcycle')notices.push('Motorcycle uses car routing as an approximation; verify motorcycle access.');
    if(d.avoidNight||d.maxDrivingHours)notices.push('Night driving and daily driving limits are preferences only in this release.');

    return NextResponse.json({outbound,inbound,notices},{headers});
  }catch(e){return fail(e instanceof Error&&['Duplicate consecutive locations','Routing quota reached. Try again later.','Routing provider could not calculate this route.','Incomplete route returned.','Invalid route geometry.'].includes(e.message)?e.message:'Unable to calculate journey. Please try again.',502);}
}

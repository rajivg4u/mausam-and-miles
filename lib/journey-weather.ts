import type { JourneyCheckpoint, JourneyRoute, RoutePoint } from './journey-types';
export type Forecast = { code:number; temperature:number|null; rain:number|null; precipitation:number|null; wind:number|null; visibility:number|null; isDay:boolean };
export type WeatherSample = JourneyCheckpoint & { forecast:Forecast|null; reason?:"horizon"|"provider" };
export type WeatherResponse = { samples:WeatherSample[]; partial:boolean };
export function condition(f:Forecast|null) {
  if(!f)return {color:'#aab5bd',icon:'?',label:'Forecast unavailable'};
  if(f.code>=95)return {color:'#842b52',icon:'⛈️',label:'Thunderstorm'};
  if([45,48].includes(f.code)||(f.visibility!==null&&f.visibility<1000))return {color:'#71818a',icon:'🌫️',label:'Reduced visibility'};
  if([65,67,82,63,81].includes(f.code))return {color:'#dc4141',icon:'🌧️',label:'Moderate / heavy rain'};
  if([51,53,55,56,57,61,66,80].includes(f.code))return {color:'#e58b35',icon:'🌦️',label:'Light rain / drizzle'};
  if(f.code===0||f.code===1)return {color:'#24985b',icon:f.isDay?'☀️':'🌙',label:'Clear / mostly clear'};
  return {color:'#d6ad35',icon:[71,73,75,77,85,86].includes(f.code)?'❄️':'☁️',label:[71,73,75,77,85,86].includes(f.code)?'Snow':'Cloudy'};
}
export function sampleKey(c:JourneyCheckpoint){return `${c.point[0]},${c.point[1]}@${c.arrival}`;}
// Checkpoints are inserted into the road geometry by the scheduler, in travel order.
export function weatherSegments(route:JourneyRoute,samples:WeatherSample[]) {
  const lookup=new Map(samples.map(s=>[sampleKey(s),s.forecast]));
  const segments:{points:RoutePoint[]; forecast:Forecast|null; start:JourneyCheckpoint; end:JourneyCheckpoint}[]=[];
  let start=0;
  for(let i=0;i<route.checkpoints.length-1;i++){
    const a=route.checkpoints[i],b=route.checkpoints[i+1];
    if(a.distanceKm===b.distanceKm)continue;
    let end=start+1;
    while(end<route.geometry.length&&(route.geometry[end][0]!==b.point[0]||route.geometry[end][1]!==b.point[1]))end++;
    if(end>=route.geometry.length)return [];
    segments.push({points:route.geometry.slice(start,end+1),forecast:lookup.get(sampleKey(a))??null,start:a,end:b});start=end;
  }
  return segments;
}

// Refine only intervals with usable forecasts at both ends. Hazardous
// conditions at either available endpoint also justify additional sampling.
export function needsRefinement(a:Forecast|null,b:Forecast|null):boolean {
  const hazard=(f:Forecast|null)=>!!f&&(f.code>=95||[63,65,67,81,82].includes(f.code)||(f.wind!==null&&f.wind>=40)||(f.visibility!==null&&f.visibility<1000));
  if(hazard(a)||hazard(b))return true;
  if(!a||!b)return false;
  const delta=(x:number|null,y:number|null,n:number)=>x!==null&&y!==null&&Math.abs(x-y)>=n;
  return condition(a).color!==condition(b).color||delta(a.rain,b.rain,30)||delta(a.temperature,b.temperature,5)||delta(a.wind,b.wind,15);
}
export function refinementCandidates(route:JourneyRoute,samples:WeatherSample[]):JourneyCheckpoint[]{
  const lookup=new Map(samples.map(s=>[sampleKey(s),s.forecast]));
  return (route.adaptiveCandidates??[]).filter(c=>{
    const i=route.checkpoints.findIndex(p=>p.distanceKm>c.distanceKm);
    if(i<=0)return false;
    const a=route.checkpoints[i-1],b=route.checkpoints[i];
    return needsRefinement(lookup.get(sampleKey(a))??null,lookup.get(sampleKey(b))??null);
  });
}
export function sampledRoute(route:JourneyRoute,samples:WeatherSample[]):JourneyRoute{
  const keys=new Set(samples.map(sampleKey));
  const extra=(route.adaptiveCandidates??[]).filter(c=>keys.has(sampleKey(c)));
  return {...route,checkpoints:[...route.checkpoints,...extra].sort((a,b)=>a.distanceKm-b.distanceKm||Date.parse(a.arrival)-Date.parse(b.arrival))};
}
export async function loadJourneyWeather(routes:JourneyRoute[],signal:AbortSignal):Promise<WeatherResponse>{
  async function load(points:JourneyCheckpoint[]):Promise<WeatherResponse>{
    const unique=[...new Map(points.map(p=>[sampleKey(p),p])).values()];
    const samples:WeatherSample[]=[];let partial=false;
    // Keep each request below the existing API's count and body-size limits.
    for(let i=0;i<unique.length;i+=200){
      const batch=unique.slice(i,i+200);
      try{
        const r=await fetch('/api/journey/weather',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({checkpoints:batch}),signal});
        if(!r.ok)throw Error('Weather request failed');
        const data=await r.json() as WeatherResponse;
        samples.push(...data.samples);partial=partial||data.partial;
      }catch(e){
        if(signal.aborted)throw e;
        partial=true;
        samples.push(...batch.map(p=>({...p,forecast:null,reason:'provider' as const})));
      }
    }
    return {samples,partial};
  }
  const baseline=await load(routes.flatMap(r=>r.checkpoints));
  const today=Math.floor(Date.now()/86400000)*86400000;
  const extra=routes.flatMap(r=>refinementCandidates(r,baseline.samples)).filter(c=>Date.parse(c.arrival)>=today&&Date.parse(c.arrival)<today+16*86400000);
  const refined=await load(extra);
  return {samples:[...baseline.samples,...refined.samples],partial:baseline.partial||refined.partial};
}

// Merge adjacent road sections with the same displayed condition, but never
// merge across a scheduled pause (arrival and departure have different times).
export function weatherSections(route:JourneyRoute,samples:WeatherSample[]){
  const groups: {points:RoutePoint[]; start:JourneyCheckpoint; end:JourneyCheckpoint; forecasts:Forecast[]; forecast:Forecast|null}[]=[];
  for(const s of weatherSegments(route,samples)){
    const last=groups[groups.length-1];
    if(last && condition(last.forecast).label===condition(s.forecast).label &&
       last.end.arrival===s.start.arrival && last.end.distanceKm===s.start.distanceKm){
      for(const point of s.points.slice(1))last.points.push(point);last.end=s.end;
      if(s.forecast)last.forecasts.push(s.forecast);
    }else groups.push({points:[...s.points],start:s.start,end:s.end,forecast:s.forecast,forecasts:s.forecast?[s.forecast]:[]});
  }
  return groups;
}

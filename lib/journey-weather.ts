import type { JourneyCheckpoint, JourneyRoute, RoutePoint } from './journey-types';
export type Forecast = { code:number; temperature:number|null; rain:number|null; precipitation:number|null; wind:number|null; visibility:number|null; isDay:boolean };
export type WeatherSample = JourneyCheckpoint & { forecast:Forecast|null; reason?:"horizon"|"provider" };
export type WeatherIssue = 'transient'|'rate_limited'|'unavailable';
export type WeatherResponse = { samples:WeatherSample[]; partial:boolean; issue?:WeatherIssue };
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
const BATCH_SIZE=200, RECOVERY_DELAY_MS=1200;
function inForecastWindow(p:JourneyCheckpoint){
  const today=Math.floor(Date.now()/86400000)*86400000,t=Date.parse(p.arrival);
  return t>=today&&t<today+16*86400000;
}
function missingSample(p:JourneyCheckpoint):WeatherSample{
  return {...p,forecast:null,reason:inForecastWindow(p)?'provider':'horizon'};
}
function issuePriority(issue:WeatherIssue|undefined){
  return issue==='rate_limited'?3:issue==='unavailable'?2:issue==='transient'?1:0;
}
function combinedIssue(a:WeatherIssue|undefined,b:WeatherIssue|undefined){
  return issuePriority(a)>=issuePriority(b)?a:b;
}
function responseFrom(samples:WeatherSample[],issue?:WeatherIssue):WeatherResponse{
  const partial=samples.some(s=>!s.forecast&&s.reason==='provider');
  return {samples,partial,...(partial?{issue:issue??'transient'}:{})};
}
function delayRecovery(signal:AbortSignal){
  return new Promise<void>((resolve,reject)=>{
    if(signal.aborted){reject(new DOMException('Aborted','AbortError'));return;}
    const stop=()=>{clearTimeout(timer);signal.removeEventListener('abort',stop);reject(new DOMException('Aborted','AbortError'));};
    const timer=setTimeout(()=>{signal.removeEventListener('abort',stop);resolve();},RECOVERY_DELAY_MS);
    signal.addEventListener('abort',stop,{once:true});
  });
}
export async function loadJourneyWeather(routes:JourneyRoute[],signal:AbortSignal,onProgress?:(data:WeatherResponse)=>void):Promise<WeatherResponse>{
  // At most ONE automatic recovery request per load (baseline or refinement),
  // targeting only missing eligible checkpoints. Never retry rate-limit or
  // non-recoverable failures or out-of-window checkpoints automatically.
  let recoveryUsed=false;
  async function readBatch(batch:JourneyCheckpoint[]):Promise<WeatherResponse>{
    if(signal.aborted)throw new DOMException('Aborted','AbortError');
    try{
      const r=await fetch('/api/journey/weather',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({checkpoints:batch}),signal});
      if(!r.ok){
        const issue:WeatherIssue=r.status===429?'rate_limited':r.status===502||r.status===504?'transient':'unavailable';
        return responseFrom(batch.map(missingSample),issue);
      }
      const data=await r.json() as WeatherResponse;
      if(!Array.isArray(data.samples))throw Error('Invalid weather response');
      const byKey=new Map(data.samples.map(s=>[sampleKey(s),s]));
      const samples=batch.map(p=>{
        const s=byKey.get(sampleKey(p));
        if(s?.reason==='horizon')return {...p,forecast:null,reason:'horizon' as const};
        if(!s?.forecast||!Number.isFinite(s.forecast.code))return missingSample(p);
        return {...p,forecast:s.forecast};
      });
      return responseFrom(samples,data.issue);
    }catch(e){
      if(signal.aborted)throw e;
      return responseFrom(batch.map(missingSample),'transient');
    }
  }
  async function load(points:JourneyCheckpoint[]):Promise<WeatherResponse>{
    const unique=[...new Map(points.map(p=>[sampleKey(p),p])).values()];
    const samples:WeatherSample[]=[];let issue:WeatherIssue|undefined;
    for(let i=0;i<unique.length;i+=BATCH_SIZE){
      const batch=unique.slice(i,i+BATCH_SIZE);
      // Stop rather than send more requests during a quota or hard service error.
      if(issue==='rate_limited'||issue==='unavailable'){samples.push(...batch.map(missingSample));continue;}
      const r=await readBatch(batch);
      samples.push(...r.samples);issue=combinedIssue(issue,r.issue);
    }
    return responseFrom(samples,issue);
  }
  async function recover(data:WeatherResponse):Promise<WeatherResponse>{
    if(recoveryUsed||!data.partial||data.issue!=='transient')return data;
    const missing=data.samples.filter(s=>!s.forecast&&s.reason==='provider'&&inForecastWindow(s)).slice(0,BATCH_SIZE);
    if(!missing.length)return data;
    recoveryUsed=true;
    await delayRecovery(signal);
    // Strip response fields; the recovery request contains only original checkpoint values.
    const retry=await readBatch(missing.map(({point,distanceKm,arrival})=>({point,distanceKm,arrival})));
    const repaired=new Map(retry.samples.map(s=>[sampleKey(s),s]));
    return responseFrom(data.samples.map(s=>s.forecast?s:repaired.get(sampleKey(s))??s),combinedIssue(data.issue,retry.issue));
  }
  const publish=(data:WeatherResponse)=>{if(!signal.aborted)onProgress?.(data);};
  let baseline=await load(routes.flatMap(r=>r.checkpoints));
  publish(baseline);
  baseline=await recover(baseline);
  publish(baseline);
  if(baseline.issue==='rate_limited'||baseline.issue==='unavailable')return baseline;
  // Adaptive sampling always uses the recovered baseline, never a fabricated
  // forecast. Previously available baseline data is not held back by refinement.
  const extra=routes.flatMap(r=>refinementCandidates(r,baseline.samples)).filter(inForecastWindow);
  let refined=await load(extra);
  const combine=()=>responseFrom([...baseline.samples,...refined.samples],combinedIssue(baseline.issue,refined.issue));
  publish(combine());
  refined=await recover(refined);
  return combine();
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

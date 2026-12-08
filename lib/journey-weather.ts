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
  const segments:{points:RoutePoint[]; forecast:Forecast|null}[]=[];
  let start=0;
  for(let i=0;i<route.checkpoints.length-1;i++){
    const a=route.checkpoints[i],b=route.checkpoints[i+1];
    if(a.distanceKm===b.distanceKm)continue;
    let end=start+1;
    while(end<route.geometry.length&&(route.geometry[end][0]!==b.point[0]||route.geometry[end][1]!==b.point[1]))end++;
    if(end>=route.geometry.length)return [];
    segments.push({points:route.geometry.slice(start,end+1),forecast:lookup.get(sampleKey(a))??null});start=end;
  }
  return segments;
}

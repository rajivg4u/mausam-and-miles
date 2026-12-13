import type { JourneyRoute } from './journey-types';
export type StopPreferences = { restHours: number; restMinutes: number; meals: boolean };
export const DEFAULT_STOP_PREFERENCES: StopPreferences = { restHours: 2.5, restMinutes: 20, meals: true };
export type StopSuggestion = { id: string; kind: 'rest' | 'meal'; title: string; arrival: string; distanceKm: number; durationMinutes: number; reason: string; beforeDeparture?: boolean };
const MIN=60000, DAY=86400000, IST=330*MIN;
const windows=[{name:'Breakfast',from:420,to:600,ideal:480,minutes:30},{name:'Lunch',from:720,to:870,ideal:780,minutes:45},{name:'Tea / coffee',from:960,to:1050,ideal:990,minutes:15},{name:'Dinner',from:1140,to:1260,ideal:1170,minutes:45}];
// Suggestions use the original itinerary clock; accepted stops require replanning.
export function recommendStops(route: JourneyRoute, preferences: StopPreferences): StopSuggestion[] {
  const interval=preferences.restHours*60*MIN, rest=preferences.restMinutes*MIN;
  if(!Number.isFinite(interval)||interval<60*MIN||interval>240*MIN||!Number.isFinite(rest)||rest<MIN)return [];
  const result:StopSuggestion[]=[], seen=new Set<string>();
  const planned=route.stops.slice(0,-1);
  let start=Date.parse(route.departure), distance=0, continuous=0;
  if(!Number.isFinite(start))return [];
  const dayOf=(t:number)=>Math.floor((t+IST)/DAY)*DAY-IST;
  for(const stop of route.stops){
    const end=Date.parse(stop.arrival), duration=end-start;
    if(duration>0){
      const candidates:{from:number;to:number;ideal:number;key:string;name:string;minutes:number}[]=[];
      if(preferences.meals)for(let day=dayOf(start);day<=end;day+=DAY)for(const w of windows){
        const key=`${day}:${w.name}`, from=day+w.from*MIN,to=day+w.to*MIN;
        if(seen.has(key)||to<=start||from>=end)continue;
        if(planned.some(s=>Date.parse(s.departure)-Date.parse(s.arrival)>=w.minutes*MIN && Math.min(to,Date.parse(s.departure))-Math.max(from,Date.parse(s.arrival))>=w.minutes*MIN)){seen.add(key);continue;}
        candidates.push({from,to,ideal:day+w.ideal*MIN,key,name:w.name,minutes:w.minutes});
      }
      let cursor=start;
      while(cursor<end && result.length<100){
        const due=cursor+Math.max(0,interval-continuous);
        const meal=candidates.find(m=>!seen.has(m.key)&&m.to>cursor&&Math.max(cursor,m.from)<end-10*MIN);
        const mealTime=meal?Math.max(cursor,meal.from,Math.min(meal.ideal,Math.max(meal.from,due),meal.to)):Infinity;
        const useMeal=!!meal&&mealTime<=due&&mealTime<end-10*MIN;
        const time=useMeal?mealTime:due;
        if(time>=end-10*MIN){continuous+=end-cursor;break;}
        if(!useMeal && stop===route.stops[route.stops.length-1] && end-time<30*MIN){continuous+=end-cursor;break;}
        const beforeDeparture=useMeal&&time===Date.parse(route.departure);
        const minutes=useMeal?Math.max(meal.minutes,preferences.restMinutes):preferences.restMinutes;
        if(useMeal)seen.add(meal.key);
        result.push({id:`${time}:${useMeal?meal.name:'rest'}`,kind:useMeal?'meal':'rest',title:useMeal?meal.name:'Rest break',arrival:new Date(time).toISOString(),distanceKm:distance+(stop.distanceKm-distance)*(time-start)/duration,durationMinutes:minutes,beforeDeparture,reason:beforeDeparture?'Have this meal before departure if convenient.':useMeal?'Meal window and rest opportunity combined.':'Estimated driving reaches your preferred rest interval.'});
        cursor=time;continuous=0;
      }
    }
    if(Date.parse(stop.departure)-end>=rest)continuous=0;
    start=Date.parse(stop.departure);distance=stop.distanceKm;
  }
  return result;
}

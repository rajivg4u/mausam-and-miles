import type { JourneyRoute, RoutePoint } from './journey-types';
import type { StopSuggestion } from './stop-recommendations';
export function pointAtDistance(route:JourneyRoute,km:number): RoutePoint | undefined{
 const points=route.geometry;if(points.length<2)return points[0];
 const lengths=points.slice(1).map((p,i)=>{const q=points[i],r=Math.PI/180;return 6371*2*Math.asin(Math.min(1,Math.sqrt(Math.sin((p[0]-q[0])*r/2)**2+Math.cos(q[0]*r)*Math.cos(p[0]*r)*Math.sin((p[1]-q[1])*r/2)**2)));});
 let remaining=lengths.reduce((a,b)=>a+b,0)*Math.max(0,Math.min(1,km/(route.distanceKm||1)));
 for(let i=0;i<lengths.length;i++){if(remaining<=lengths[i]){const t=lengths[i]?remaining/lengths[i]:0;return [points[i][0]+t*(points[i+1][0]-points[i][0]),points[i][1]+t*(points[i+1][1]-points[i][1])];}remaining-=lengths[i];}return points[points.length-1];
}

export type JourneyEvent = {id:string; title:string; kind:'start'|'destination'|'break'|'overnight'|'attraction'|'fuel'|'stop'|'resume'; point:RoutePoint; arrival:string; end?:string; originalArrival?:string; detail:string; suggested?:boolean; route:JourneyRoute};
export type StopGroup = {route:JourneyRoute; label:string; suggestions:StopSuggestion[]};
export function journeyEvents(group:StopGroup):JourneyEvent[]{
 const {route,label,suggestions}=group;
 const events:JourneyEvent[]=[];
 const add=(id:string,title:string,kind:JourneyEvent['kind'],point:RoutePoint,arrival:string,detail:string,suggested=false)=>events.push({id:label+':'+id,title,kind,point,arrival,detail,suggested,route});
 add('start',route.originName||'Starting place','start',route.geometry[0],route.departure,'Departure');
 for(const s of suggestions){const point=pointAtDistance(route,s.distanceKm);if(point)add('suggested:'+s.id,s.title,'break',point,s.arrival,`${s.durationMinutes} min · ${s.beforeDeparture?'Before departure':'Approx. '+Math.round(s.distanceKm)+' km'} · Suggested`,true);}
 route.stops.forEach((s,i)=>{const last=i===route.stops.length-1;const kind=last?'destination':s.nights?'overnight':s.purpose==='sightseeing'?'attraction':s.purpose==='fuel'||s.purpose==='charging'?'fuel':'stop';const minutes=Math.round((Date.parse(s.departure)-Date.parse(s.arrival))/60000);add('stop:'+i,s.name,kind,s.point,s.arrival,last?'Destination':s.nights?`Overnight stay · ${s.nights} night(s)`:`${s.purpose||'Planned stop'} · ${minutes} min`);if(!last&&s.departure!==s.arrival)add('resume:'+i,s.name,'resume',s.point,s.departure,'Resume journey');});
 const ordered=events.sort((a,b)=>Date.parse(a.arrival)-Date.parse(b.arrival)||(a.kind==='start'?1:b.kind==='start'?-1:0));
 let delay=0;
 const iso=(t:number)=>new Date(t).toISOString();
 return ordered.map(e=>{
  const originalArrival=e.arrival;
  const suggestion=suggestions.find(s=>e.id===label+':suggested:'+s.id);
  const base=Date.parse(originalArrival);
  if(suggestion?.beforeDeparture)return {...e,originalArrival,arrival:iso(base-suggestion.durationMinutes*60000),end:originalArrival};
  const arrival=iso(base+delay);
  if(suggestion){delay+=suggestion.durationMinutes*60000;return {...e,originalArrival,arrival,end:iso(base+delay)};}
  return {...e,originalArrival,arrival};
 });
}

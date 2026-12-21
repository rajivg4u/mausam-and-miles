import type { RoutePoint, JourneyRoute, JourneyCheckpoint, ScheduledStop } from './journey-types';
export type RoadLeg = { geometry: RoutePoint[]; metres: number; seconds: number; name: string; breakMinutes: number; overnight?: { nights: number; resumeTime: string } };
function distance(a: RoutePoint,b: RoutePoint) {
  const r=Math.PI/180, dlat=(b[0]-a[0])*r, dlon=(b[1]-a[1])*r;
  const h=Math.sin(dlat/2)**2+Math.cos(a[0]*r)*Math.cos(b[0]*r)*Math.sin(dlon/2)**2;
  return 12742000*Math.asin(Math.sqrt(Math.min(1,h)));
}
export function schedule(legs: RoadLeg[], start: string, intervalKm: number): JourneyRoute {
  if (!legs.length || !Number.isFinite(Date.parse(start)) || intervalKm<=0) throw new Error('Invalid schedule');
  let clock=Date.parse(start), metres=0, seconds=0, next=intervalKm*1000;
  const iso=(t:number)=>new Date(t).toISOString();
  const geometry:RoutePoint[]=[], stops:ScheduledStop[]=[], checkpoints:JourneyCheckpoint[]=[{point:legs[0].geometry[0],distanceKm:0,arrival:iso(clock)}];
  for(const leg of legs){
    const points=leg.geometry, cumulative=[0];
    for(let i=1;i<points.length;i++) cumulative.push(cumulative[i-1]+distance(points[i-1],points[i]));
    const length=cumulative[cumulative.length-1];
    let i=1, cursor=geometry.length?1:0;
    while(next<metres+leg.metres){
      const fraction=(next-metres)/leg.metres, target=fraction*length;
      while(i<points.length-1&&cumulative[i]<target)i++;
      const a=points[i-1],b=points[i], span=cumulative[i]-cumulative[i-1], f=span?(target-cumulative[i-1])/span:0;
      const point:RoutePoint=[a[0]+(b[0]-a[0])*f,a[1]+(b[1]-a[1])*f];
      while(cursor<i)geometry.push(points[cursor++]);
      geometry.push(point);
      checkpoints.push({point,distanceKm:next/1000,arrival:iso(clock+fraction*leg.seconds*1000)});
      next+=intervalKm*1000;
    }
    for(let j=cursor;j<points.length;j++)geometry.push(points[j]);
    metres+=leg.metres;seconds+=leg.seconds;clock+=leg.seconds*1000;
    const point=points[points.length-1], arrival=iso(clock);
    if(leg.overnight){
      const {nights,resumeTime}=leg.overnight;
      if(!Number.isInteger(nights)||nights<1||nights>7||!/^([01]\d|2[0-3]):[0-5]\d$/.test(resumeTime))throw new Error('Invalid overnight stay');
      const local=new Date(clock+330*60000);
      const [hour,minute]=resumeTime.split(':').map(Number);
      clock=Date.UTC(local.getUTCFullYear(),local.getUTCMonth(),local.getUTCDate()+nights,hour,minute)-330*60000;
    }else clock+=leg.breakMinutes*60000;
    stops.push({name:leg.name,point,arrival,departure:iso(clock),distanceKm:metres/1000,...(leg.overnight?{nights:leg.overnight.nights}:{})});
    checkpoints.push({point,distanceKm:metres/1000,arrival});
    if(iso(clock)!==arrival)checkpoints.push({point,distanceKm:metres/1000,arrival:iso(clock)});
    while(next<=metres)next+=intervalKm*1000;
  }
  return {geometry,distanceKm:metres/1000,drivingSeconds:seconds,departure:start,arrival:iso(clock),stops,checkpoints};
}

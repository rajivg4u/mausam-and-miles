// Instance-local cache of validated provider road legs only. Never store a JourneyResult,
// place names, planned stop durations, personal preferences, forecast data or API keys.
import type { RoutePoint } from './journey-types';
export type RoadGeometryLeg={geometry:RoutePoint[];metres:number;seconds:number};
export const ROAD_CACHE_TTL_MS=10*60*1000;
const MAX_ENTRIES=24, MAX_POINTS=160000, MAX_PER_ACCOUNT=6;
type Entry={account:string;expires:number;points:number;legs:RoadGeometryLeg[]};
// Exact provider coordinates and routing-affecting options; no rounded coordinates.
// The transport preference is also included conservatively, though both use the car profile today.
export function roadGeometryKey(coordinates:number[][],avoidTolls:boolean,transport:'car'|'motorcycle'){
  return JSON.stringify(['heiGIT-ors-v2/driving-car/geojson',coordinates,avoidTolls,transport]);
}
export function createRoadGeometryCache(options:{now?:()=>number;ttlMs?:number;maxEntries?:number;maxPoints?:number;maxPerAccount?:number}={}){
  const now=options.now??Date.now,ttl=options.ttlMs??ROAD_CACHE_TTL_MS;
  const maxEntries=options.maxEntries??MAX_ENTRIES,maxPoints=options.maxPoints??MAX_POINTS,maxPerAccount=options.maxPerAccount??MAX_PER_ACCOUNT;
  const entries=new Map<string,Entry>();let totalPoints=0;
  const key=(account:string,signature:string)=>JSON.stringify([account,signature]);
  function remove(k:string){const old=entries.get(k);if(old){entries.delete(k);totalPoints-=old.points;}}
  function prune(){const t=now();for(const [k,e] of entries)if(e.expires<=t)remove(k);}
  function get(account:string,signature:string):RoadGeometryLeg[]|undefined{
    if(!account)return;
    prune();const k=key(account,signature),entry=entries.get(k);
    if(!entry)return;
    // LRU ordering does not extend original expiry.
    entries.delete(k);entries.set(k,entry);return entry.legs;
  }
  function put(account:string,signature:string,legs:RoadGeometryLeg[]){
    if(!account||!legs.length)return;
    const points=legs.reduce((n,l)=>n+l.geometry.length,0);
    if(points>maxPoints||maxEntries<1||maxPerAccount<1)return;
    prune();const k=key(account,signature);remove(k);
    const owned=[...entries].filter(([,e])=>e.account===account);
    while(owned.length>=maxPerAccount){const oldest=owned.shift()!;remove(oldest[0]);}
    while(entries.size&&(entries.size>=maxEntries||totalPoints+points>maxPoints))remove(entries.keys().next().value!);
    // Freeze the road-only arrays so a consumer cannot mutate data used by later schedules.
    const stored=legs.map(l=>{
      const geometry=l.geometry.map(p=>Object.freeze([p[0],p[1]]) as RoutePoint);
      Object.freeze(geometry);return Object.freeze({geometry,metres:l.metres,seconds:l.seconds});
    });
    Object.freeze(stored);
    entries.set(k,{account,expires:now()+ttl,points,legs:stored});totalPoints+=points;
  }
  return {get,put};
}

export function parseRoadGeometry(data:unknown,numberOfCities:number):RoadGeometryLeg[]{
  const feature=(data as {features?:Array<{geometry?:{coordinates?:unknown};properties?:{segments?:unknown;way_points?:unknown}}>})?.features?.[0];
  const coords=feature?.geometry?.coordinates,segments=feature?.properties?.segments,indices=feature?.properties?.way_points;
  if(!Array.isArray(coords)||!Array.isArray(segments)||!Array.isArray(indices)||segments.length!==numberOfCities-1||indices.length!==numberOfCities)throw new Error('Incomplete route returned.');
  if(indices.some((v,i)=>!Number.isInteger(v)||v<0||v>=coords.length||(i>0&&v<=indices[i-1])))throw new Error('Invalid route geometry.');
  return segments.map((s,i)=>{
    if(!s||!Number.isFinite(s.distance)||s.distance<=0||!Number.isFinite(s.duration)||s.duration<0)throw new Error('Invalid route geometry.');
    const geometry:RoutePoint[]=coords.slice(indices[i],indices[i+1]+1).map(p=>{
      if(!Array.isArray(p)||!Number.isFinite(p[0])||!Number.isFinite(p[1])||Math.abs(p[0])>180||Math.abs(p[1])>90)throw new Error('Invalid route geometry.');
      return [p[1],p[0]];
    });
    if(geometry.length<2)throw new Error('Invalid route geometry.');
    return {geometry,metres:s.distance,seconds:s.duration};
  });
}

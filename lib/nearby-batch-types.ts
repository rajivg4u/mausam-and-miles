// Shared client/server contract; keep exact coordinates for ranking, round only external cache keys.
import type { StopSuggestion } from './stop-recommendations';
export const NEARBY_BATCH_SIZE = 15;
export const NEARBY_CATEGORIES = ['breakfast','lunch','dinner','tea_coffee','rest'] as const;
export type NearbyCategory = typeof NEARBY_CATEGORIES[number];
export type NearbyLookup = {lat:number;lon:number;category:NearbyCategory};
export type NearbyPlace = {id:string;name:string;kind:string;source:string;distanceKm:number;latitude:number;longitude:number;rating?:number};
export type NearbyResult = {places:NearbyPlace[];partial:boolean};
export type NearbyBatchResult = NearbyResult & {key:string};
export function isNearbyLookup(v:unknown):v is NearbyLookup {
  if(!v || typeof v!=='object')return false;
  const q=v as NearbyLookup;
  return Number.isFinite(q.lat)&&q.lat>=6&&q.lat<=38&&Number.isFinite(q.lon)&&q.lon>=68&&q.lon<=98&&NEARBY_CATEGORIES.includes(q.category);
}
export const nearbyKey=(q:NearbyLookup)=>`${q.lat}:${q.lon}:${q.category}`;
export const discoveryKey=(q:NearbyLookup)=>`v2:${q.lat.toFixed(2)}:${q.lon.toFixed(2)}:${q.category}`;
export function nearbyCategory(stop:Pick<StopSuggestion,'kind'|'title'>):NearbyCategory {
  return stop.kind==='rest'?'rest':stop.title==='Tea / coffee'?'tea_coffee':stop.title.toLowerCase() as NearbyCategory;
}

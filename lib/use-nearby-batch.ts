'use client';
import { useEffect,useMemo,useSyncExternalStore } from 'react';
import { createNearbyBatchController } from './nearby-batch-controller';
import type { NearbyLookup } from './nearby-batch-types';
import type { JourneyResult } from './journey-types';

export function useNearbyBatch(journey:JourneyResult,accountId:string,lookups:NearbyLookup[]){
  // A different journey or authenticated account always gets an isolated cache.
  // Keep the controller while changing the selected direction or stop preferences.
  const {controller}=useMemo(()=>({journey,accountId,controller:createNearbyBatchController()}),[journey,accountId]);
  const results=useSyncExternalStore(controller.subscribe,controller.getSnapshot,controller.getSnapshot);
  useEffect(()=>()=>controller.pause(),[controller]);
  useEffect(()=>{controller.setActive(lookups);},[controller,lookups]);
  return {results,invalidate:controller.invalidate};
}

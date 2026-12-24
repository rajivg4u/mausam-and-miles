// One controller per authenticated journey. No module-global or persisted personal results.
import { NEARBY_BATCH_SIZE, isNearbyLookup, nearbyKey, type NearbyLookup, type NearbyResult, type NearbyBatchResult } from './nearby-batch-types';

export type NearbyView = {status:'loading'|'done'|'error';result:NearbyResult|null;slow:boolean};
type Entry = NearbyView & {query:NearbyLookup;attempts:number;nextAt:number};
const MAX_ATTEMPTS=10, POLL_MS=45000, CAPACITY=400, COALESCE_MS=80;
const loading=(query:NearbyLookup):Entry=>({query,status:'loading',result:null,slow:false,attempts:0,nextAt:0});
const view=(entry:Entry):NearbyView=>({status:entry.status,result:entry.result,slow:entry.slow});
type Options={request?:(items:NearbyLookup[],signal:AbortSignal)=>Promise<Response>;now?:()=>number;setTimer?:(fn:()=>void,delay:number)=>ReturnType<typeof setTimeout>;clearTimer?:(timer:ReturnType<typeof setTimeout>)=>void;jitter?:()=>number};
export function createNearbyBatchController(options:Options={}){
  const request=options.request??((items,signal)=>fetch('/api/recommendations/nearby/batch',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({lookups:items}),signal,cache:'no-store'}));
  const now=options.now??Date.now,setTimer=options.setTimer??setTimeout,clearTimer=options.clearTimer??clearTimeout;
  const jitter=options.jitter??(()=>Math.floor(Math.random()*5000));
  const entries=new Map<string,Entry>();
  let active=new Set<string>(),snapshot=new Map<string,NearbyView>(),cooldown=0;
  let timer:ReturnType<typeof setTimeout>|undefined,flight:AbortController|undefined;
  const listeners=new Set<()=>void>();
  function publish(){
    snapshot=new Map([...entries].map(([k,e])=>[k,view(e)]));
    for(const listener of listeners)listener();
  }
  function stopTimer(){if(timer!==undefined)clearTimer(timer);timer=undefined;}
  function schedule(){
    stopTimer();
    if(flight||!active.size)return;
    const times=[...active].map(k=>entries.get(k)?.nextAt??Infinity).filter(Number.isFinite);
    if(!times.length)return;
    timer=setTimer(()=>{timer=undefined;void run();},Math.max(COALESCE_MS,cooldown-now(),Math.min(...times)-now()));
  }
  function trim(){
    if(entries.size<=CAPACITY)return;
    for(const key of entries.keys()){
      if(entries.size<=CAPACITY)break;
      if(!active.has(key))entries.delete(key);
    }
  }
  function setActive(lookups:NearbyLookup[]){
    const next=new Map(lookups.filter(isNearbyLookup).map(q=>[nearbyKey(q),q]));
    active=new Set(next.keys());
    let changed=false;
    for(const [key,q] of next){
      if(!entries.has(key)){entries.set(key,loading(q));changed=true;}
    }
    const size=entries.size;trim();
    if(changed||entries.size!==size)publish();
    // Switching views does not cancel a valid in-flight batch. Keep its results
    // for when the user comes back, and only poll the currently selected view.
    schedule();
  }
  function finishAttempt(entry:Entry,result:NearbyResult){
    entry.result=result;
    entry.attempts++;
    entry.slow=result.partial;
    const retry=result.partial&&entry.attempts<MAX_ATTEMPTS;
    entry.nextAt=retry?now()+POLL_MS:Infinity;
    entry.status=result.places.length||!retry?'done':'loading';
  }
  function fail(entry:Entry){
    entry.status=entry.result?.places.length?'done':'error';
    entry.nextAt=Infinity;entry.slow=false;
  }
  async function run(){
    if(flight||now()<cooldown){schedule();return;}
    // Initial lookups take priority over polls; one request in flight at a time.
    const keys=[...active].filter(k=>(entries.get(k)?.nextAt??Infinity)<=now())
      .sort((a,b)=>(entries.get(a)?.attempts??0)-(entries.get(b)?.attempts??0)).slice(0,NEARBY_BATCH_SIZE);
    if(!keys.length){schedule();return;}
    const batch=keys.map(k=>entries.get(k)!);
    const controller=new AbortController();flight=controller;
    try{
      const response=await request(batch.map(e=>e.query),controller.signal);
      if(flight!==controller||controller.signal.aborted)return;
      if(response.status===429){
        const raw=response.headers.get('Retry-After');
        const seconds=raw===null?60:Number(raw);
        cooldown=now()+Math.max(45,Math.min(3600,Number.isFinite(seconds)?seconds:60))*1000+jitter();
        for(const e of batch){
          e.attempts++;e.slow=true;
          if(e.attempts>=MAX_ATTEMPTS)fail(e);
          else e.nextAt=cooldown;
        }
      }else if(response.status===401||response.status===403){
        // A lost session must not keep displaying prior private recommendations.
        const queries=[...active].map(k=>entries.get(k)?.query).filter((q):q is NearbyLookup=>!!q);
        entries.clear();
        for(const q of queries){const e=loading(q);fail(e);entries.set(nearbyKey(q),e);}
      }else if(!response.ok){batch.forEach(fail);}
      else{
        const body=await response.json() as {results:NearbyBatchResult[]};
        if(flight!==controller||controller.signal.aborted)return;
        if(!Array.isArray(body.results))throw Error('Invalid batch response');
        const byKey=new Map(body.results.map(r=>[r.key,r]));
        for(const e of batch){
          const result=byKey.get(nearbyKey(e.query));
          if(result&&Array.isArray(result.places)&&typeof result.partial==='boolean')finishAttempt(e,{places:result.places,partial:result.partial});
          else fail(e);
        }
      }
    }catch{if(flight===controller&&!controller.signal.aborted)batch.forEach(fail);}
    finally{
      if(flight===controller){flight=undefined;trim();publish();schedule();}
    }
  }
  function pause(){
    stopTimer();flight?.abort();flight=undefined;active.clear();
  }
  function invalidate(){
    // A newly saved personal contribution may affect multiple nearby searches.
    // Cancel any pre-save snapshot and invalidate all cached cards in this journey.
    stopTimer();flight?.abort();flight=undefined;
    const queries=[...active].map(k=>entries.get(k)?.query).filter((q):q is NearbyLookup=>!!q);
    entries.clear();active.clear();publish();setActive(queries);
  }
  return {setActive,pause,invalidate,subscribe:(listener:()=>void)=>{listeners.add(listener);return()=>{listeners.delete(listener);};},getSnapshot:()=>snapshot};
}

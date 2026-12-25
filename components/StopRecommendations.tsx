"use client";
import RecommendPlace from './RecommendPlace';
import { Sparkles, Coffee, Utensils, Armchair, X, ChevronDown } from 'lucide-react';
import type { JourneyEvent, StopGroup } from '@/lib/journey-events';
import type { StopPreferences } from '@/lib/stop-recommendations';
import { useMemo, type Dispatch, type SetStateAction } from 'react';
import { nearbyCategory, nearbyKey, type NearbyLookup } from '@/lib/nearby-batch-types';
import { useNearbyBatch } from '@/lib/use-nearby-batch';
import type { JourneyResult } from '@/lib/journey-types';
const duration=(m:number)=>`${Math.floor(m/60)}h ${Math.round(m%60)}m`;
export default function StopRecommendations({journey,accountId,groups,events,preferences,setPreferences,dismissed,setDismissed}:{journey:JourneyResult;accountId:string;groups:StopGroup[];events:JourneyEvent[];preferences:StopPreferences;setPreferences:Dispatch<SetStateAction<StopPreferences>>;dismissed:string[];setDismissed:Dispatch<SetStateAction<string[]>>}){
  const routes=groups.map(g=>g.route);
  const byId=useMemo(()=>new Map(events.map(e=>[e.id,e])),[events]);
  const lookupsById=useMemo(()=>{
    const lookups=new Map<string,NearbyLookup>();
    for(const group of groups)for(const stop of group.suggestions){
      const id=group.label+':suggested:'+stop.id,point=byId.get(id)?.point;
      if(point)lookups.set(id,{lat:point[0],lon:point[1],category:nearbyCategory(stop)});
    }
    return lookups;
  },[groups,byId]);
  const lookups=useMemo(()=>accountId?[...lookupsById.values()]:[],[lookupsById,accountId]);
  const {results,invalidate}=useNearbyBatch(journey,accountId,lookups);
  const all=groups.flatMap(g=>g.suggestions), extra=all.reduce((n,s)=>n+(s.beforeDeparture?0:s.durationMinutes),0);
  const original=routes.reduce((n,r)=>n+(Date.parse(r.arrival)-Date.parse(r.departure))/60000,0);
  return <details className="smart-stops"><summary><Sparkles size={22}/><span><strong>Smart stop recommendations</strong><small>{all.length} suggested breaks · {duration(extra)} additional time</small></span><ChevronDown className="smart-chevron" size={20}/></summary>
    <div className="smart-body">
    <div className="journey-grid smart-settings"><label>Rest break after<select value={preferences.restHours} onChange={e=>{setPreferences(p=>({...p,restHours:Number(e.target.value)}));setDismissed([]);}}>{[2,2.5,3,4].map(n=><option key={n} value={n}>{n} hours</option>)}</select></label><label>Break duration<select value={preferences.restMinutes} onChange={e=>{setPreferences(p=>({...p,restMinutes:Number(e.target.value)}));setDismissed([]);}}>{[15,20,30,45].map(n=><option key={n} value={n}>{n} minutes</option>)}</select></label></div>
    <div className="journey-checks"><label><input type="checkbox" checked={preferences.meals} onChange={e=>{setPreferences(p=>({...p,meals:e.target.checked}));setDismissed([]);}}/> Recommend meal breaks</label></div>
    {groups.map(g=><section className="smart-group" key={g.label}><h3>{g.label} journey</h3>{!g.suggestions.length?<p>No additional break windows suggested.</p>:g.suggestions.map(s=>{const Icon=s.kind==='rest'?Armchair:s.title==='Breakfast'||s.title==='Tea / coffee'?Coffee:Utensils;return <article className="smart-card" key={s.id}><div className="smart-icon"><Icon size={21}/></div><div className="smart-copy"><strong>{s.title}</strong><small>{new Date(byId.get(g.label+':suggested:'+s.id)?.arrival??s.arrival).toLocaleString('en-IN',{timeZone:'Asia/Kolkata',dateStyle:'medium',timeStyle:'short'})} IST · {s.beforeDeparture?'Before departure':`Approx. ${Math.round(s.distanceKm)} km`}</small><p>{s.reason}</p></div><span className="smart-duration">{s.durationMinutes} min</span><button type="button" className="smart-dismiss" aria-label={`Dismiss ${s.title}`} title={`Dismiss ${s.title}`} onClick={()=>setDismissed(old=>[...old,`${g.label}:${s.id}`])}><X size={18}/></button><RecommendPlace route={g.route} nearest={byId.get(g.label+':suggested:'+s.id)?.point} stop={s} nearby={lookupsById.get(g.label+':suggested:'+s.id)?results.get(nearbyKey(lookupsById.get(g.label+':suggested:'+s.id)!)):undefined} onSaved={invalidate}/></article>;})}</section>)}
    {dismissed.length>0&&<button type="button" className="journey-secondary" onClick={()=>setDismissed([])}>Restore dismissed suggestions</button>}
    <div className="journey-grid smart-totals"><div><small>Original journey</small><strong>{duration(original)}</strong></div><div><small>With suggested breaks</small><strong>{duration(original+extra)}</strong></div></div>
    <p className="journey-notice">Estimates exclude detours and time before departure. Break locations use the original itinerary; displayed times include suggested delays. add a suitable named stop and plan again to update arrival times and weather. Take breaks whenever needed.</p>
    {all.length>0&&<footer style={{borderTop:'1px solid #e6ece8',paddingTop:12,marginTop:8,color:'#71818a',fontSize:12,lineHeight:1.6,overflowWrap:'anywhere'}}>
      <div>Place discovery powered by <a href="https://www.geoapify.com/" target="_blank" rel="noopener noreferrer" style={{color:'#176b64',textDecoration:'underline'}}>Geoapify</a> · Map data © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer" style={{color:'#176b64',textDecoration:'underline'}}>OpenStreetMap contributors</a></div>
      <div>Check access and opening hours before travelling.</div>
    </footer>}
    </div></details>;
}

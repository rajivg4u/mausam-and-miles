'use client';
import {useState,useEffect} from 'react';
import type {JourneyRoute} from '@/lib/journey-types';
import type {StopSuggestion} from '@/lib/stop-recommendations';
const cats=[['breakfast','Breakfast'],['lunch','Lunch'],['dinner','Dinner'],['tea_coffee','Tea / coffee'],['rest','Rest break'],['overnight','Overnight'],['attraction','Attraction'],['fuel','Fuel'],['hidden_gem','Hidden gem'],['ev_charging','EV charging']];
const facilities=[['restrooms','Restrooms'],['parking','Parking'],['vegetarian','Vegetarian'],['non_vegetarian','Non-vegetarian'],['family_friendly','Family friendly'],['accessible','Accessible'],['ev_charging','EV charging'],['open_late','Open late']];
const costs=[['not_applicable','Unknown / not applicable'],['free','Free'],['under_100','Below ₹100'],['100_250','₹100–250'],['250_500','₹250–500'],['500_1000','₹500–1000'],['over_1000','Above ₹1000']];
function pointAtDistance(route:JourneyRoute,km:number){
 const points=route.geometry;if(points.length<2)return points[0];
 const lengths=points.slice(1).map((p,i)=>{const q=points[i],r=Math.PI/180;return 6371*2*Math.asin(Math.min(1,Math.sqrt(Math.sin((p[0]-q[0])*r/2)**2+Math.cos(q[0]*r)*Math.cos(p[0]*r)*Math.sin((p[1]-q[1])*r/2)**2)));});
 let remaining=lengths.reduce((a,b)=>a+b,0)*Math.max(0,Math.min(1,km/(route.distanceKm||1)));
 for(let i=0;i<lengths.length;i++){if(remaining<=lengths[i]){const t=lengths[i]?remaining/lengths[i]:0;return [points[i][0]+t*(points[i+1][0]-points[i][0]),points[i][1]+t*(points[i+1][1]-points[i][1])];}remaining-=lengths[i];}return points[points.length-1];
}
type NearbyPlace={id:string;name:string;kind:string;source:string;distanceKm:number;latitude:number;longitude:number;rating?:number};
// Serialize discovery requests to respect the provider concurrency limit.
let discoveryQueue: Promise<void> = Promise.resolve();
function NearbyPlaces({lat,lon,category}:{lat:number;lon:number;category:string}){
 const [result,setResult]=useState<{places:NearbyPlace[];partial:boolean}|null>(null);
 const [status,setStatus]=useState<'loading'|'done'|'error'>('loading');
 const [slow,setSlow]=useState(false);
 useEffect(()=>{
  const controller=new AbortController();
  const timer=setTimeout(()=>setSlow(true),5000);
  const run=async()=>{
   if(controller.signal.aborted)return;
   try{
    for(let attempt=0;attempt<2;attempt++){
     if(controller.signal.aborted)return;
     try{
      const response=await fetch(`/api/recommendations/nearby?lat=${lat}&lon=${lon}&category=${encodeURIComponent(category)}`,{signal:controller.signal});
      if(!response.ok){if(response.status===401||response.status===400||response.status===429)break;throw new Error('search');}
      const data=await response.json() as {places:NearbyPlace[];partial:boolean};
      if(controller.signal.aborted)return;
      if(!Array.isArray(data.places))throw new Error('invalid response');
      if(data.places.length||!data.partial||attempt===1){setResult(data);setStatus('done');return;}
     }catch{if(controller.signal.aborted)return;}
     if(attempt===0)await new Promise<void>(resolve=>setTimeout(resolve,1500));
    }
    if(!controller.signal.aborted)setStatus('error');
   }finally{clearTimeout(timer);}
  };
  discoveryQueue=discoveryQueue.then(run,run);
  return ()=>{controller.abort();clearTimeout(timer);};
 },[lat,lon,category]);
 return <div className="nearby-results"><strong>Recommended places nearby</strong>
 {status==='loading'&&<p role="status">{slow?'Recommendations are taking a little longer than expected. Is there a place nearby you already know or would like to try?':'Finding suitable places nearby…'}</p>}
 {status==='error'&&<p role="status">Recommendations are temporarily unavailable. Is there a place nearby you already know or would like to try?</p>}
 {status==='done'&&result&&<>{result.places.slice(0,3).map(p=><div className="nearby-place" key={p.id}><strong>{p.name}</strong><small>{p.kind.replace(/_/g,' ')} · {p.distanceKm.toFixed(1)} km from estimated break location (straight line)</small><small>{p.source}{p.rating?` · Your rating ${p.rating}/5`:''} · Opening hours not verified</small><a href={`https://www.openstreetmap.org/?mlat=${p.latitude}&mlon=${p.longitude}#map=17/${p.latitude}/${p.longitude}`} target="_blank" rel="noopener noreferrer">View on map</a></div>)}
 {!result.places.length&&<p role="status">{result.partial?'Recommendations are temporarily unavailable.':'No suitable named places found within 5 km.'} Is there a place nearby you already know or would like to try?</p>}
 {!!result.places.length&&<>{result.partial&&<small>Some sources are temporarily unavailable.</small>}<small>Map data © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap contributors</a>. Check access and opening hours before travelling.</small></>}
 </>}
 </div>;
}
export default function RecommendPlace({route,stop}:{route:JourneyRoute;stop:StopSuggestion}){
 const nearest=pointAtDistance(route,stop.distanceKm);
 const [open,setOpen]=useState(false),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[saved,setSaved]=useState(false);
 const [selected,setSelected]=useState([stop.kind==='rest'?'rest':stop.title==='Tea / coffee'?'tea_coffee':stop.title.toLowerCase()]);
 const [features,setFeatures]=useState<string[]>([]);
 return <div className="contribution-area">{nearest&&<NearbyPlaces key={`${nearest[0]}:${nearest[1]}:${stop.title}`} lat={nearest[0]} lon={nearest[1]} category={stop.kind==='rest'?'rest':stop.title==='Tea / coffee'?'tea_coffee':stop.title.toLowerCase()}/>}{saved&&<p className="contribution-note">Recommendation saved.</p>}<button type="button" className="journey-secondary" onClick={()=>setOpen(v=>!v)}>{open?'Close contribution form':'＋ Recommend a place nearby'}</button>
 {open&&<form className="contribution-form" onSubmit={async e=>{e.preventDefault();if(busy)return;const f=new FormData(e.currentTarget);setBusy(true);setMessage('');try{const res=await fetch('/api/recommendations',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:f.get('name'),address:f.get('address'),latitude:Number(f.get('lat')),longitude:Number(f.get('lon')),categories:selected,facilities:features,rating:Number(f.get('rating')),cost_band:f.get('cost'),experience:f.get('experience'),visited_on:f.get('visited'),visibility:f.get('visibility'),confirmedLocation:f.get('confirm')==='on'})});const data=await res.json();if(!res.ok)throw new Error(data.error||'Unable to save.');setSaved(true);setOpen(false);setMessage('Saved successfully. Shared contributions await moderation.');}catch(err){setMessage(err instanceof Error?err.message:'Unable to save.');}finally{setBusy(false);}}}>
 <fieldset disabled={busy}><legend>Recommend a place</legend><label>Place name<input name="name" required maxLength={160}/></label><label>Address / town<input name="address" maxLength={500}/></label><p>Approximate break area: {nearest?`${nearest[0].toFixed(5)}, ${nearest[1].toFixed(5)}`:'Unavailable'}. Enter the actual place coordinates, not the estimated break location.</p><div className="journey-grid"><label>Latitude<input name="lat" type="number" step="any" min={-90} max={90} required/></label><label>Longitude<input name="lon" type="number" step="any" min={-180} max={180} required/></label></div><label className="contribution-check"><input name="confirm" type="checkbox" required/> I have checked the actual place location.</label><strong>Recommended for</strong><div className="contribution-options">{cats.map(([v,l])=><label key={v}><input type="checkbox" checked={selected.includes(v)} onChange={e=>setSelected(old=>e.target.checked?[...old,v]:old.filter(x=>x!==v))}/>{l}</label>)}</div><label>Rating<select name="rating" required defaultValue=""><option value="" disabled>Select rating</option>{[1,2,3,4,5].map(n=><option key={n}>{n}</option>)}</select></label><label>Approximate cost per person<select name="cost">{costs.map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label><strong>Facilities</strong><div className="contribution-options">{facilities.map(([v,l])=><label key={v}><input type="checkbox" checked={features.includes(v)} onChange={e=>setFeatures(old=>e.target.checked?[...old,v]:old.filter(x=>x!==v))}/>{l}</label>)}</div><label>Experience<textarea name="experience" maxLength={2000} rows={3}/></label><label>Visit date (optional)<input name="visited" type="date" max={new Date().toISOString().slice(0,10)}/></label><label>Visibility<select name="visibility" defaultValue="private"><option value="private">Only me</option><option value="public">Share with community (pending review)</option></select></label><button className="journey-secondary" disabled={busy||!selected.length} type="submit">{busy?'Saving…':'Save recommendation'}</button></fieldset></form>}{message&&<p role="status">{message}</p>}</div>;
}

'use client';
import {useState,useEffect} from 'react';
import { Heart, MapPin } from 'lucide-react';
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
function NearbyPlaces({lat,lon,category}:{lat:number;lon:number;category:string}){
 const [result,setResult]=useState<{places:NearbyPlace[];partial:boolean}|null>(null);
 const [status,setStatus]=useState<'loading'|'done'|'error'>('loading');
 const [slow,setSlow]=useState(false);
 useEffect(()=>{
  const controller=new AbortController();
  const timer=setTimeout(()=>setSlow(true),5000);
  let poll:ReturnType<typeof setTimeout>|undefined;
  let attempts=0;
  const run=async()=>{
   if(controller.signal.aborted)return;
   try{
    const response=await fetch(`/api/recommendations/nearby?lat=${lat}&lon=${lon}&category=${encodeURIComponent(category)}`,{signal:controller.signal});
    if(!response.ok)throw new Error('search');
    const data=await response.json() as {places:NearbyPlace[];partial:boolean};
    if(controller.signal.aborted)return;
    if(!Array.isArray(data.places))throw new Error('invalid response');
    setResult(data);
    if(data.places.length||!data.partial)setStatus('done');
    if(data.partial&&++attempts<10)poll=setTimeout(run,45000);
    else setStatus('done');
   }catch{if(!controller.signal.aborted)setStatus('error');}
  };
  void run();
  return ()=>{controller.abort();clearTimeout(timer);if(poll)clearTimeout(poll);};
 },[lat,lon,category]);
 return <div className="nearby-results"><strong>Recommended places nearby</strong>
 {status==='loading'&&<p role="status">{slow?'Recommendations are taking a little longer than expected.':'Finding suitable places nearby…'}</p>}
 {status==='error'&&<p role="status">Recommendations are temporarily unavailable.</p>}
 {status==='done'&&result&&<>{result.places.slice(0,3).map(p=><div className="nearby-place" key={p.id}><div style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:8}}>
 <strong>{p.name}</strong>
 <a href={`https://www.openstreetmap.org/?mlat=${p.latitude}&mlon=${p.longitude}#map=17/${p.latitude}/${p.longitude}`} target="_blank" rel="noopener noreferrer" title="View on map" aria-label={`View ${p.name} on map (opens in a new tab)`} style={{display:'inline-flex',alignItems:'center',justifyContent:'center',width:32,height:32,borderRadius:6,background:'#e8f3ed',color:'#176b64',flexShrink:0}}><MapPin size={17} strokeWidth={1.8} aria-hidden="true"/></a>
 </div><small>{p.kind.replace(/_/g,' ')} · {p.distanceKm.toFixed(1)} km from estimated break location (straight line)</small><small>{p.source}{p.rating?` · Your rating ${p.rating}/5`:''} · Opening hours not verified</small></div>)}
 {!result.places.length&&<p role="status">{result.partial?'Recommendations are temporarily unavailable.':'No suitable named places found within 15 km.'}</p>}
 {!!result.places.length&&result.partial&&<small>Some sources are temporarily unavailable.</small>}
 </>}
 <div style={{marginTop:10,paddingTop:10,borderTop:'1px solid #e6ece8'}}>
 <strong>{status==='done'&&result&&!result.partial&&!result.places.length?'Every great discovery starts somewhere.':'Know a hidden gem nearby?'}</strong>
 <p>{status==='done'&&result&&!result.partial&&!result.places.length?'Know a great spot? Help us put it on the map.':'Share a place you love and help fellow travellers discover something special.'}</p>
 </div>
 </div>;
}
export default function RecommendPlace({route,stop}:{route:JourneyRoute;stop:StopSuggestion}){
 const nearest=pointAtDistance(route,stop.distanceKm);
 const [open,setOpen]=useState(false),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[saved,setSaved]=useState(false);
 const [selected,setSelected]=useState([stop.kind==='rest'?'rest':stop.title==='Tea / coffee'?'tea_coffee':stop.title.toLowerCase()]);
 const [features,setFeatures]=useState<string[]>([]);
 return <div className="contribution-area">{nearest&&<NearbyPlaces key={`${nearest[0]}:${nearest[1]}:${stop.title}`} lat={nearest[0]} lon={nearest[1]} category={stop.kind==='rest'?'rest':stop.title==='Tea / coffee'?'tea_coffee':stop.title.toLowerCase()}/>}{saved&&<p className="contribution-note">Thank you for sharing a place you love!</p>}<button type="button" className="journey-secondary" aria-expanded={open} onClick={()=>setOpen(v=>!v)}>{open?'Cancel':<><Heart size={16} aria-hidden="true" style={{verticalAlign:'middle',marginRight:6,flexShrink:0}}/>Share your favourite place</>}</button>
 {open&&<form className="contribution-form" onSubmit={async e=>{e.preventDefault();if(busy)return;const f=new FormData(e.currentTarget);setBusy(true);setMessage('');try{const res=await fetch('/api/recommendations',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:f.get('name'),address:f.get('address'),latitude:Number(f.get('lat')),longitude:Number(f.get('lon')),categories:selected,facilities:features,rating:Number(f.get('rating')),cost_band:f.get('cost'),experience:f.get('experience'),visited_on:f.get('visited'),visibility:f.get('visibility'),confirmedLocation:f.get('confirm')==='on'})});const data=await res.json();if(!res.ok)throw new Error(data.error||'Unable to save.');setSaved(true);setOpen(false);setMessage(f.get('visibility')==='public'?'Your favourite place has been saved and will be shared with the community after review.':'Your favourite place has been saved privately.');}catch(err){setMessage(err instanceof Error?err.message:'Unable to save.');}finally{setBusy(false);}}}>
 <fieldset disabled={busy}><legend>Share a place you love</legend><label>Place name<input name="name" required maxLength={160}/></label><label>Address / town<input name="address" maxLength={500}/></label><p>Approximate break area: {nearest?`${nearest[0].toFixed(5)}, ${nearest[1].toFixed(5)}`:'Unavailable'}. Enter the actual place coordinates, not the estimated break location.</p><div className="journey-grid"><label>Latitude<input name="lat" type="number" step="any" min={-90} max={90} required/></label><label>Longitude<input name="lon" type="number" step="any" min={-180} max={180} required/></label></div><label className="contribution-check"><input name="confirm" type="checkbox" required/> I have checked the actual place location.</label><strong>Recommended for</strong><div className="contribution-options">{cats.map(([v,l])=><label key={v}><input type="checkbox" checked={selected.includes(v)} onChange={e=>setSelected(old=>e.target.checked?[...old,v]:old.filter(x=>x!==v))}/>{l}</label>)}</div><label>Rating<select name="rating" required defaultValue=""><option value="" disabled>Select rating</option>{[1,2,3,4,5].map(n=><option key={n}>{n}</option>)}</select></label><label>Approximate cost per person<select name="cost">{costs.map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label><strong>Facilities</strong><div className="contribution-options">{facilities.map(([v,l])=><label key={v}><input type="checkbox" checked={features.includes(v)} onChange={e=>setFeatures(old=>e.target.checked?[...old,v]:old.filter(x=>x!==v))}/>{l}</label>)}</div><label>What did you love about this place?<textarea placeholder="Tell us what made this place special for you…" name="experience" maxLength={2000} rows={3}/></label><label>Visit date (optional)<input name="visited" type="date" max={new Date().toISOString().slice(0,10)}/></label><label>Who would you like to share this with?<select name="visibility" defaultValue="private"><option value="private">Only me</option><option value="public">Share with community (pending review)</option></select></label><button className="journey-secondary" disabled={busy||!selected.length} type="submit">{busy?'Saving…':<><Heart size={16} aria-hidden="true" style={{verticalAlign:'middle',marginRight:6,flexShrink:0}}/>Save your favourite place</>}</button></fieldset></form>}{message&&<p role="status">{message}</p>}</div>;
}

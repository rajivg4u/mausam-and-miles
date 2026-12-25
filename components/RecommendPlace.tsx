'use client';
import {useMemo,useState} from 'react';
import type { NearbyView } from '@/lib/nearby-batch-controller';
import { isNearbyLookup, nearbyCategory } from '@/lib/nearby-batch-types';
import { Heart, MapPin } from 'lucide-react';
import NamedPlacePicker from './NamedPlacePicker';
import {routeSearchWindow,routePlaceMatch,type NamedPlace} from '@/lib/named-place';
import type {JourneyRoute,RoutePoint} from '@/lib/journey-types';
import type {StopSuggestion} from '@/lib/stop-recommendations';
const cats=[['breakfast','Breakfast'],['lunch','Lunch'],['dinner','Dinner'],['tea_coffee','Tea / coffee'],['rest','Rest break'],['overnight','Overnight'],['attraction','Attraction'],['fuel','Fuel'],['hidden_gem','Hidden gem'],['ev_charging','EV charging']];
const facilities=[['restrooms','Restrooms'],['parking','Parking'],['vegetarian','Vegetarian'],['non_vegetarian','Non-vegetarian'],['family_friendly','Family friendly'],['accessible','Accessible'],['ev_charging','EV charging'],['open_late','Open late']];
const costs=[['not_applicable','Unknown / not applicable'],['free','Free'],['under_100','Below ₹100'],['100_250','₹100–250'],['250_500','₹250–500'],['500_1000','₹500–1000'],['over_1000','Above ₹1000']];
function NearbyPlaces({nearby,valid}:{nearby?:NearbyView;valid:boolean}){
 const {result,status,slow}=nearby??{result:null,status:valid?'loading':'error',slow:false};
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
export default function RecommendPlace({route,nearest,stop,nearby,onSaved}:{route:JourneyRoute;nearest:RoutePoint|undefined;stop:StopSuggestion;nearby?:NearbyView;onSaved:()=>void}){
 const [open,setOpen]=useState(false),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[saved,setSaved]=useState(false);
 const [selected,setSelected]=useState<string[]>([nearbyCategory(stop)]);
 const [features,setFeatures]=useState<string[]>([]);
 const [place,setPlace]=useState<NamedPlace|null>(null);
 const [visibility,setVisibility]=useState("private");
 const window=useMemo(()=>open?routeSearchWindow(route,stop.distanceKm):null,[open,route,stop.distanceKm]);
 const selectedPlace=place&&routePlaceMatch(window,[place.latitude,place.longitude])?place:null;
 function resetForm() {
   setPlace(null);setSelected([nearbyCategory(stop)]);setFeatures([]);setVisibility("private");
 }
 return <div className="contribution-area">
  {nearest&&<NearbyPlaces nearby={nearby} valid={isNearbyLookup({lat:nearest[0],lon:nearest[1],category:nearbyCategory(stop)})}/>}
  {saved&&<p className="contribution-note">Thank you for sharing a place you love!</p>}
  <button type="button" className="journey-secondary" aria-expanded={open} disabled={busy} onClick={()=>{if(open)resetForm();setOpen(v=>!v);setMessage('');setSaved(false);}}>
    {open?'Cancel':<><Heart size={16} aria-hidden="true" style={{verticalAlign:'middle',marginRight:6,flexShrink:0}}/>Share your favourite place</>}
  </button>
  {open&&<form className="contribution-form" onSubmit={async e=>{
    e.preventDefault();if(busy||!selectedPlace||!selected.length)return;
    const f=new FormData(e.currentTarget);setBusy(true);setMessage('');
    try{
      const rating=f.get('rating');
      const res=await fetch('/api/recommendations',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({
          name:selectedPlace.name,address:selectedPlace.address,latitude:selectedPlace.latitude,longitude:selectedPlace.longitude,
          categories:selected,facilities:features,rating:rating?Number(rating):null,
          cost_band:f.get('cost')||'not_applicable',experience:f.get('experience')||'',
          visited_on:f.get('visited')||null,visibility,confirmedLocation:true
        })
      });
      const data=await res.json();if(!res.ok)throw new Error(data.error||'Unable to save.');
      setSaved(true);setOpen(false);resetForm();onSaved();
      setMessage(visibility==='public'?'Your favourite place has been saved and will be shared with the community after review.':'Your favourite place has been saved privately.');
    }catch(err){setMessage(err instanceof Error?err.message:'Unable to save.');}finally{setBusy(false);}
  }}>
    <fieldset disabled={busy}>
      <legend>Find your favourite place</legend>
      <NamedPlacePicker key={JSON.stringify(window)} window={window} value={selectedPlace} onSelect={next=>{if(!next&&place){setSelected([nearbyCategory(stop)]);setFeatures([]);setVisibility("private");}setPlace(next);}} disabled={busy}/>
      {selectedPlace&&<>
        <small className="contribution-defaults">{selected.length ? cats.filter(([v])=>selected.includes(v)).map(([,label])=>label).join(', ') : 'Choose at least one recommendation category'} · {visibility==='private'?'Only me':'Community (pending review)'}</small>
        <details className="contribution-details">
          <summary>Add recommendation details (optional)</summary>
          <div className="contribution-detail-fields">
            <strong>Recommended for</strong>
            <div className="contribution-options">{cats.map(([v,l])=><label key={v}><input type="checkbox" checked={selected.includes(v)} onChange={e=>setSelected(old=>e.target.checked?[...old,v]:old.filter(x=>x!==v))}/>{l}</label>)}</div>
            <label>Your rating (optional)<select name="rating" defaultValue=""><option value="">Not rated</option>{[1,2,3,4,5].map(n=><option key={n} value={n}>{n}</option>)}</select></label>
            <label>Approximate cost per person<select name="cost" defaultValue="not_applicable">{costs.map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label>
            <strong>Facilities</strong><div className="contribution-options">{facilities.map(([v,l])=><label key={v}><input type="checkbox" checked={features.includes(v)} onChange={e=>setFeatures(old=>e.target.checked?[...old,v]:old.filter(x=>x!==v))}/>{l}</label>)}</div>
            <label>What did you love about this place?<textarea placeholder="Tell us what made this place special for you…" name="experience" maxLength={2000} rows={3}/></label>
            <label>Visit date (optional)<input name="visited" type="date" max={new Date().toISOString().slice(0,10)}/></label>
            <label>Who would you like to share this with?<select name="visibility" value={visibility} onChange={e=>setVisibility(e.target.value)}><option value="private">Only me</option><option value="public">Share with community (pending review)</option></select></label>
          </div>
        </details>
        <button className="journey-secondary contribution-save" disabled={busy||!selected.length} type="submit">
          {busy?'Saving…':<><Heart size={16} aria-hidden="true"/>Save your favourite place</>}
        </button>
        <small>Saving a favourite informs your nearby recommendations. It does not change the current route.</small>
      </>}
    </fieldset>
  </form>}
  {message&&<p role="status">{message}</p>}
 </div>;
}

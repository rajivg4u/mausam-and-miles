"use client";
import { useEffect, useRef, useState } from "react";
import type { City } from "@/lib/types";
import type { JourneyDraft, JourneyStop, StopPurpose } from "@/lib/journey-types";

function PlaceInput({ label, value, onChange }: { label: string; value: City | null; onChange: (city: City | null) => void }) {
  const [query, setQuery] = useState(value?.name ?? "");
  const [results, setResults] = useState<City[]>([]);
  const [status, setStatus] = useState("");
  useEffect(() => { if (value) setQuery(value.name); }, [value]);
  useEffect(() => {
    if (value || query.trim().length < 2) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setStatus("Searching…");
      try {
        const response = await fetch(`/api/geocode?q=${encodeURIComponent(query.trim())}`, { signal: controller.signal });
        if (!response.ok) throw new Error();
        const cities: City[] = await response.json();
        if (!controller.signal.aborted) { setResults(cities); setStatus(cities.length ? "" : "No matching places."); }
      } catch { if (!controller.signal.aborted) setStatus("Search unavailable. Please try again."); }
    }, 350);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [query, value]);
  return <div className="journey-field"><label>{label}<input value={query} autoComplete="off" placeholder="Search a city or town" onChange={e => { setQuery(e.target.value); onChange(null); setResults([]); setStatus(""); }} onKeyDown={e => { if (e.key === "Escape") setResults([]); }} /></label>
    {value && <small>{[value.state, value.country].filter(Boolean).join(", ")}</small>}
    {!value && status && <small role="status">{status}</small>}
    {!value && results.length > 0 && <div className="journey-results">{results.map(c => <button type="button" key={`${c.latitude},${c.longitude}`} onClick={() => { onChange(c); setQuery(c.name); setResults([]); setStatus(""); }}>{[c.name,c.state,c.country].filter(Boolean).join(", ")}</button>)}</div>}
  </div>;
}
const purposes: Record<StopPurpose,string> = {break:"Short break",food:"Food break",sightseeing:"Sightseeing",overnight:"Overnight stay",fuel:"Fuel stop",charging:"EV charging"};
function indiaNow() { return new Date(Date.now()+330*60000).toISOString().slice(0,16); }
export default function JourneyPlanner({ initialOrigin }: { initialOrigin: City }) {
  const [origin,setOrigin]=useState<City|null>(initialOrigin);
  const [destination,setDestination]=useState<City|null>(null);
  const [departure,setDeparture]=useState(indiaNow);
  const [round,setRound]=useState(false);
  const [returnDeparture,setReturnDeparture]=useState("");
  const [transport,setTransport]=useState<JourneyDraft["transport"]>("car");
  const [travellers,setTravellers]=useState(2);
  const [stops,setStops]=useState<JourneyStop[]>([]);
  const [forecast,setForecast]=useState<JourneyDraft["forecast"]>("smart");
  const [budget,setBudget]=useState("");
  const [maxDrivingHours,setMaxDrivingHours]=useState(8);
  const [avoidNight,setAvoidNight]=useState(false);
  const [avoidTolls,setAvoidTolls]=useState(false);
  const [fuel,setFuel]=useState("petrol");
  const [interests,setInterests]=useState<string[]>([]);
  const [message,setMessage]=useState("");
  const [locating,setLocating]=useState(false);
  const [draft,setDraft]=useState<JourneyDraft|null>(null);
  const nextId=useRef(1);
  const updateStop=(id:number,patch:Partial<JourneyStop>)=>setStops(old=>old.map(s=>s.id===id?{...s,...patch}:s));
  async function locate() {
    if (!navigator.geolocation) {setMessage("Location is unavailable on this device.");return;}
    setLocating(true);setMessage("");
    navigator.geolocation.getCurrentPosition(async ({coords})=>{
      try {const r=await fetch(`/api/reverse-geocode?lat=${coords.latitude}&lon=${coords.longitude}`);if(!r.ok)throw new Error();const c:City=await r.json();if(c.country!=="India")throw new Error();setOrigin(c);setDraft(null);}catch{setMessage("Unable to identify an Indian starting place. Please search manually.");}finally{setLocating(false);}
    },()=>{setLocating(false);setMessage("Location permission unavailable. Please search manually.");},{timeout:10000});
  }
  return <form className="journey-form" onChange={()=>setDraft(null)} onSubmit={e=>{
    e.preventDefault();setDraft(null);setMessage("");
    if(!origin||!destination){setMessage("Select both places from the search results.");return;}
    if(origin.latitude===destination.latitude&&origin.longitude===destination.longitude){setMessage("Choose a different destination.");return;}
    if(departure<indiaNow()){setMessage("Choose a future departure time.");return;}
    if(round&&(!returnDeparture||returnDeparture<=departure)){setMessage("Return departure must be after outbound departure.");return;}
    setDraft({origin,destination,departure,returnDeparture:round?returnDeparture:null,transport,travellers,stops,forecast,budget:budget?Number(budget):null,maxDrivingHours,avoidNight,avoidTolls,interests,fuel});
  }}>
    <h2>Plan your journey</h2><small>India · All times in IST · Route calculation coming in V4.3.2</small>
    <div className="journey-grid"><PlaceInput label="Starting place" value={origin} onChange={c=>{setOrigin(c);setDraft(null);}}/><PlaceInput label="Destination" value={destination} onChange={c=>{setDestination(c);setDraft(null);}}/></div>
    <button type="button" className="journey-secondary" disabled={locating} onClick={()=>void locate()}>{locating?"Locating…":"Use my current location"}</button>
    <div className="journey-grid">
      <label>Departure date and time<input type="datetime-local" required value={departure} onChange={e=>setDeparture(e.target.value)}/></label>
      <label>Journey type<select value={round?"round":"one"} onChange={e=>setRound(e.target.value==="round")}><option value="one">One way</option><option value="round">Round trip</option></select></label>
      {round&&<label>Return departure<input type="datetime-local" required value={returnDeparture} onChange={e=>setReturnDeparture(e.target.value)}/></label>}
      <label>Transport<select value={transport} onChange={e=>setTransport(e.target.value as JourneyDraft["transport"])}><option value="car">Car</option><option value="motorcycle">Motorcycle</option></select></label>
      <label>Travellers<input type="number" min="1" max="50" required value={travellers} onChange={e=>setTravellers(Number(e.target.value))}/></label>
    </div>
    <div className="journey-stop-heading"><h3>Planned stops ({stops.length})</h3><button type="button" className="journey-secondary" disabled={stops.length>=20} onClick={()=>{setDraft(null);setStops(old=>[...old,{id:nextId.current++,location:null,purpose:"break",durationMinutes:30}]);}}>+ Add stop</button></div>
    <small>Leave a stop location empty to request a suggested location in a later release.</small>
    {stops.map((s,i)=><div className="journey-stop" key={s.id}><div className="journey-stop-heading"><strong>Stop {i+1}</strong><button type="button" className="journey-secondary" onClick={()=>{setDraft(null);setStops(old=>old.filter(x=>x.id!==s.id));}}>Remove</button></div><div className="journey-grid"><PlaceInput label="Stop location (optional)" value={s.location} onChange={c=>{updateStop(s.id,{location:c});setDraft(null);}}/><label>Purpose<select value={s.purpose} onChange={e=>{const purpose=e.target.value as StopPurpose;updateStop(s.id,{purpose,durationMinutes:purpose==="overnight"?720:30});}}>{Object.entries(purposes).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label><label>Duration (minutes)<input type="number" min="5" max="10080" step="5" required value={s.durationMinutes} onChange={e=>updateStop(s.id,{durationMinutes:Number(e.target.value)})}/></label></div></div>)}
    <details><summary>Additional journey preferences</summary><div className="journey-grid"><label>Weather forecast<select value={forecast} onChange={e=>setForecast(e.target.value as JourneyDraft["forecast"])}><option value="smart">Smart — adaptive 25–50 km</option><option value="standard">Standard — 50 km</option><option value="detailed">Detailed — 25 km</option></select></label><label>Budget (₹)<input type="number" min="0" value={budget} onChange={e=>setBudget(e.target.value)}/></label><label>Maximum daily driving hours<input type="number" min="1" max="24" required value={maxDrivingHours} onChange={e=>setMaxDrivingHours(Number(e.target.value))}/></label><label>Fuel type<select value={fuel} onChange={e=>setFuel(e.target.value)}>{["petrol","diesel","electric","hybrid","cng"].map(x=><option key={x}>{x}</option>)}</select></label></div><div className="journey-checks"><label><input type="checkbox" checked={avoidNight} onChange={e=>setAvoidNight(e.target.checked)}/> Avoid night driving</label><label><input type="checkbox" checked={avoidTolls} onChange={e=>setAvoidTolls(e.target.checked)}/> Avoid tolls</label>{["Hills","Beaches","Cities","Countryside"].map(x=><label key={x}><input type="checkbox" checked={interests.includes(x)} onChange={e=>setInterests(old=>e.target.checked?[...old,x]:old.filter(v=>v!==x))}/>{x}</label>)}</div></details>
    {message&&<div className="journey-error" role="alert">{message}</div>}
    <button className="journey-submit" type="submit">Review journey inputs</button>
    {draft&&<section className="journey-review" role="status"><h3>Journey inputs ready</h3><strong>{draft.origin.name} → {draft.destination.name}</strong><div>Departure: {draft.departure.replace("T"," ")} IST · {draft.travellers} traveller(s) · {draft.transport}</div>{draft.returnDeparture&&<div>Return: {draft.returnDeparture.replace("T"," ")} IST</div>}<div>{draft.stops.length} planned stops · {draft.stops.reduce((sum,s)=>sum+s.durationMinutes,0)} minutes of breaks/stays</div><div>Forecast preference: {draft.forecast}</div><small>Preview only. No route, forecast or journey has been calculated or saved yet.</small></section>}
  </form>;
}

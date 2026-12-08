"use client";
import { useEffect, useRef, useState } from "react";
import type { City } from "@/lib/types";
import type { JourneyDraft, JourneyStop, StopPurpose, JourneyResult, ReturnMode } from "@/lib/journey-types";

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
export default function JourneyPlanner({ initialOrigin, onResult }: { initialOrigin: City; onResult: (result: JourneyResult | null) => void }) {
  const [origin,setOrigin]=useState<City|null>(initialOrigin);
  const [destination,setDestination]=useState<City|null>(null);
  const [departure,setDeparture]=useState(indiaNow);
  const [round,setRound]=useState(false);
  const [returnDeparture,setReturnDeparture]=useState("");
  const [returnMode,setReturnMode]=useState<ReturnMode|"">("");
  const [returnStops,setReturnStops]=useState<JourneyStop[]>([]);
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
  const [busy,setBusy]=useState(false);
  const requestId=useRef(0);
  const advisoryRef=useRef<HTMLDialogElement>(null);
  const departureRef=useRef<HTMLInputElement>(null);
  const returnDepartureRef=useRef<HTMLInputElement>(null);
  const acknowledgedDates=useRef<{Outbound?:string;Return?:string}>({});
  const advisoryTimer=useRef<ReturnType<typeof setTimeout>|null>(null);
  const pendingDraft=useRef<JourneyDraft|null>(null);
  const [warningLegs,setWarningLegs]=useState<string[]>([]);
  function cancelAdvisoryTimer() {
    if(advisoryTimer.current!==null) {clearTimeout(advisoryTimer.current);advisoryTimer.current=null;}
  }
  function needsWarning(leg:"Outbound"|"Return",value:string) {
    return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value) &&
      Date.parse(value+"+05:30")>Date.now()+15*86400000 &&
      acknowledgedDates.current[leg]!==value.slice(0,10);
  }
  function scheduleAdvisory(leg:"Outbound"|"Return",value:string) {
    cancelAdvisoryTimer();
    if(!needsWarning(leg,value)) return;
    advisoryTimer.current=setTimeout(()=>{
      advisoryTimer.current=null;
      if(needsWarning(leg,value)) {pendingDraft.current=null;setWarningLegs([leg]);}
    },650);
  }
  function dismissAdvisory(changeDates=false) {
    pendingDraft.current=null;
    setWarningLegs([]);
    advisoryRef.current?.close();
    if(changeDates) (warningLegs.includes("Outbound")?departureRef:returnDepartureRef).current?.focus();
  }
  useEffect(()=>{if(warningLegs.length && !advisoryRef.current?.open) advisoryRef.current?.showModal();},[warningLegs]);
  function setDraft(value:null) { pendingDraft.current=null; advisoryRef.current?.close(); requestId.current++; onResult(value); setBusy(false); }
  useEffect(()=>()=>{requestId.current++;if(advisoryTimer.current!==null)clearTimeout(advisoryTimer.current);},[]);
  const nextId=useRef(1);
  function chooseReturnMode(mode: ReturnMode | "") {
    setReturnMode(mode); setDraft(null);
    if(mode==="reverse") setReturnStops([...stops].reverse().map(s=>({...s,id:nextId.current++,location:s.location?{...s.location}:null})));
    else if(mode==="direct") setReturnStops([]);
  }
  function stopEditor(items:JourneyStop[], setter:typeof setStops, title:string) {
    const updateStop=(id:number,patch:Partial<JourneyStop>)=>{setter(old=>old.map(s=>s.id===id?{...s,...patch}:s));setDraft(null);};
    const move=(i:number,delta:number)=>{setDraft(null);setter(old=>{const copy=[...old];const j=i+delta;if(j>=0&&j<copy.length)[copy[i],copy[j]]=[copy[j],copy[i]];return copy;});};
    return <><div className="journey-stop-heading"><h3>{title} ({items.length})</h3><button type="button" className="journey-secondary" disabled={items.length>=20} onClick={()=>{setDraft(null);setter(old=>[...old,{id:nextId.current++,location:null,purpose:"break",durationMinutes:30,nights:1,resumeTime:"06:30"}]);}}>+ Add stop</button></div>
    <small>Select each stop location. Automatic suggestions will arrive in a later release.</small>
    {items.map((s,i)=><div className="journey-stop" key={s.id}><div className="journey-stop-heading"><strong>Stop {i+1}</strong><button type="button" className="journey-secondary" disabled={i===0} onClick={()=>move(i,-1)}>Move up</button><button type="button" className="journey-secondary" disabled={i===items.length-1} onClick={()=>move(i,1)}>Move down</button><button type="button" className="journey-secondary" onClick={()=>{setDraft(null);setter(old=>old.filter(x=>x.id!==s.id));}}>Remove</button></div><div className="journey-grid"><PlaceInput label="Stop location" value={s.location} onChange={c=>{updateStop(s.id,{location:c});setDraft(null);}}/><label>Purpose<select value={s.purpose} onChange={e=>{const purpose=e.target.value as StopPurpose;updateStop(s.id,{purpose});}}>{Object.entries(purposes).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>{s.purpose==="overnight"?<><label>Number of nights<input type="number" min="1" max="7" step="1" required value={s.nights} onChange={e=>updateStop(s.id,{nights:Number(e.target.value)})}/></label><label>Resume journey at (IST)<input type="time" required value={s.resumeTime} onChange={e=>updateStop(s.id,{resumeTime:e.target.value})}/></label></>:<label>Duration (minutes)<input type="number" min="5" max="10080" step="5" required value={s.durationMinutes} onChange={e=>updateStop(s.id,{durationMinutes:Number(e.target.value)})}/></label>}</div></div>)}</>;
  }
  async function locate() {
    if (!navigator.geolocation) {setMessage("Location is unavailable on this device.");return;}
    setLocating(true);setMessage("");
    navigator.geolocation.getCurrentPosition(async ({coords})=>{
      try {const r=await fetch(`/api/reverse-geocode?lat=${coords.latitude}&lon=${coords.longitude}`);if(!r.ok)throw new Error();const c:City=await r.json();if(c.country!=="India")throw new Error();setOrigin(c);setDraft(null);}catch{setMessage("Unable to identify an Indian starting place. Please search manually.");}finally{setLocating(false);}
    },()=>{setLocating(false);setMessage("Location permission unavailable. Please search manually.");},{timeout:10000});
  }
  async function calculate(draft:JourneyDraft) {
    const id=++requestId.current;setBusy(true);
    try {const r=await fetch('/api/journey/route',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(draft)});const data=await r.json();if(!r.ok)throw new Error(data.error||'Route unavailable');if(id===requestId.current){onResult(data);requestAnimationFrame(()=>document.getElementById('journey-result')?.scrollIntoView({behavior:'smooth'}));}}catch(err){if(id===requestId.current)setMessage(err instanceof Error?err.message:'Unable to plan journey.');}finally{if(id===requestId.current)setBusy(false);}
  }
  return <form className="journey-form" onChange={()=>setDraft(null)} onSubmit={async e=>{
    e.preventDefault();cancelAdvisoryTimer();setDraft(null);setMessage("");
    if(!origin||!destination){setMessage("Select both places from the search results.");return;}
    if(origin.latitude===destination.latitude&&origin.longitude===destination.longitude){setMessage("Choose a different destination.");return;}
    if(departure<indiaNow()){setMessage("Choose a future departure time.");return;}
    if(round&&(!returnDeparture||returnDeparture<=departure)){setMessage("Return departure must be after outbound departure.");return;}
    if(stops.some(s=>!s.location)){setMessage("Select a location for every stop. Automatic suggestions are coming later.");return;}
    if(round&&(!returnMode||(returnMode!=="direct"&&(!returnStops.length||returnStops.some(s=>!s.location))))){setMessage("Choose a return stop preference and select every return stop, or choose direct return.");return;}
    const draft:JourneyDraft={origin,destination,departure,returnDeparture:round?returnDeparture:null,returnMode:round&&returnMode?returnMode:null,returnStops:round&&returnMode!=="direct"?returnStops:[],transport,travellers,stops,forecast,budget:budget?Number(budget):null,maxDrivingHours,avoidNight,avoidTolls,interests,fuel};
    const legs=[...(needsWarning("Outbound",departure)?["Outbound"]:[]),...(round&&needsWarning("Return",returnDeparture)?["Return"]:[])];
    if(legs.length){pendingDraft.current=draft;setWarningLegs(legs);return;}
    await calculate(draft);
  }}>
    <h2>Plan your journey</h2><small>India · All times in IST · Road routing · Estimated timings</small>
    <div className="journey-grid"><PlaceInput label="Starting place" value={origin} onChange={c=>{setOrigin(c);setDraft(null);}}/><PlaceInput label="Destination" value={destination} onChange={c=>{setDestination(c);setDraft(null);}}/></div>
    <button type="button" className="journey-secondary" disabled={locating} onClick={()=>void locate()}>{locating?"Locating…":"Use my current location"}</button>
    <div className="journey-grid">
      <label>Departure date and time<input ref={departureRef} type="datetime-local" required value={departure} onChange={e=>{if(e.target.value.slice(0,10)!==departure.slice(0,10))delete acknowledgedDates.current.Outbound;setDeparture(e.target.value);scheduleAdvisory("Outbound",e.target.value);}}/></label>
      <label>Journey type<select value={round?"round":"one"} onChange={e=>{cancelAdvisoryTimer();const nextRound=e.target.value==="round";setRound(nextRound);if(nextRound)scheduleAdvisory("Return",returnDeparture);}}><option value="one">One way</option><option value="round">Round trip</option></select></label>
      <label>Transport<select value={transport} onChange={e=>setTransport(e.target.value as JourneyDraft["transport"])}><option value="car">Car</option><option value="motorcycle">Motorcycle</option></select></label>
      <label>Travellers<input type="number" min="1" max="50" required value={travellers} onChange={e=>setTravellers(Number(e.target.value))}/></label>
    </div>

    {stopEditor(stops,setStops,round?"Outbound stops":"Planned stops")}
    {round&&<div className="journey-stop"><h3>Return journey</h3><p>{destination?.name??"Destination"} → {origin?.name??"Starting place"}</p><label>Return departure (IST)<input ref={returnDepartureRef} type="datetime-local" required value={returnDeparture} onChange={e=>{if(e.target.value.slice(0,10)!==returnDeparture.slice(0,10))delete acknowledgedDates.current.Return;setReturnDeparture(e.target.value);scheduleAdvisory("Return",e.target.value);}}/></label><label>Return journey stops<select required value={returnMode} onChange={e=>chooseReturnMode(e.target.value as ReturnMode|"")}><option value="">Choose return stop preference</option><option value="direct">Direct return — no planned stops</option><option value="reverse">Reuse outbound stops in reverse order</option><option value="custom">Plan different stops</option></select></label>{returnMode==="reverse"&&<small>Copied outbound stops are independent. Edit them below or switch modes to copy again.</small>}{(returnMode==="reverse"||returnMode==="custom")&&stopEditor(returnStops,setReturnStops,"Return stops")}</div>}
    <details><summary>Additional journey preferences</summary><div className="journey-grid"><label>Weather forecast<select value={forecast} onChange={e=>setForecast(e.target.value as JourneyDraft["forecast"])}><option value="smart">Smart — 50 km (adaptive coming later)</option><option value="standard">Standard — 50 km</option><option value="detailed">Detailed — 25 km</option></select></label><label>Budget (₹)<input type="number" min="0" value={budget} onChange={e=>setBudget(e.target.value)}/></label><label>Maximum daily driving hours<input type="number" min="1" max="24" required value={maxDrivingHours} onChange={e=>setMaxDrivingHours(Number(e.target.value))}/></label><label>Fuel type<select value={fuel} onChange={e=>setFuel(e.target.value)}>{["petrol","diesel","electric","hybrid","cng"].map(x=><option key={x}>{x}</option>)}</select></label></div><div className="journey-checks"><label><input type="checkbox" checked={avoidNight} onChange={e=>setAvoidNight(e.target.checked)}/> Avoid night driving</label><label><input type="checkbox" checked={avoidTolls} onChange={e=>setAvoidTolls(e.target.checked)}/> Avoid tolls</label>{["Hills","Beaches","Cities","Countryside"].map(x=><label key={x}><input type="checkbox" checked={interests.includes(x)} onChange={e=>setInterests(old=>e.target.checked?[...old,x]:old.filter(v=>v!==x))}/>{x}</label>)}</div></details>
    {message&&<div className="journey-error" role="alert">{message}</div>}
    <button className="journey-submit" type="submit" disabled={busy||locating}>{busy?"Calculating journey…":"Plan my journey"}</button>

    <dialog ref={advisoryRef} className="journey-weather-dialog" aria-labelledby="journey-advisory-title" aria-describedby="journey-advisory-description" onCancel={e=>{e.preventDefault();dismissAdvisory();}}>
      <div className="journey-dialog-top"><span className="journey-dialog-icon" aria-hidden="true">⚠</span><button type="button" className="journey-dialog-close" aria-label="Close advisory" onClick={()=>dismissAdvisory()}>×</button></div>
      <h2 id="journey-advisory-title">Weather forecast advisory</h2>
      <p id="journey-advisory-description">{warningLegs.join(" and ")} travel dates are beyond the 15-day weather forecast window. You can still plan your journey and refresh the weather closer to departure.</p>
      <div className="journey-dialog-tip">For better weather insights, plan your journey within the next 15 days.</div>
      <div className="journey-dialog-actions"><button type="button" className="journey-secondary" onClick={()=>dismissAdvisory(true)}>Change dates</button><button type="button" className="journey-submit" onClick={()=>{const draft=pendingDraft.current;if(warningLegs.includes("Outbound"))acknowledgedDates.current.Outbound=departure.slice(0,10);if(warningLegs.includes("Return"))acknowledgedDates.current.Return=returnDeparture.slice(0,10);dismissAdvisory();if(draft)void calculate(draft);}}>Continue planning</button></div>
    </dialog>
  </form>;
}

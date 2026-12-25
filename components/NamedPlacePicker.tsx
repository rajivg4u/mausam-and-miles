"use client";
import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import { Check, MapPin, Search } from "lucide-react";
import { isNamedPlace, placeName, routePlaceMatch, routePlaceLabel, STOP_SEARCH_KM, ROUTE_BUFFER_KM, type NamedPlace, type RouteSearchWindow } from "@/lib/named-place";
import type { RoutePoint } from "@/lib/journey-types";

const PlacePinMap=dynamic(()=>import("./PlacePinMap"),{
  ssr:false,loading:()=> <p role="status">Loading map…</p>
});
type SearchStatus="idle"|"loading"|"done"|"error";

export default function NamedPlacePicker({window,value,onSelect,disabled}:{
  window:RouteSearchWindow|null; value:NamedPlace|null; onSelect:(place:NamedPlace|null)=>void; disabled:boolean;
}) {
  const [query,setQuery]=useState("");
  const [status,setStatus]=useState<SearchStatus>("idle");
  const [matches,setMatches]=useState<NamedPlace[]>([]);
  const [message,setMessage]=useState("");
  const [pinMode,setPinMode]=useState(false);
  const [pin,setPin]=useState<RoutePoint|null>(null);
  const request=useRef<AbortController|null>(null);
  useEffect(()=>()=>{request.current?.abort();},[]);
  const nearby=window?.centre;
  const within=(place:NamedPlace)=>!!routePlaceMatch(window,[place.latitude,place.longitude]);
  const name=placeName(query);
  const validName=!!window&&name.length>=2&&name.length<=160;

  function resetSearch(nextQuery:string) {
    request.current?.abort();request.current=null;
    setQuery(nextQuery);setMatches([]);setStatus("idle");setMessage("");
    setPinMode(false);setPin(null);onSelect(null);
  }
  async function search() {
    if(!validName||!window||!nearby||disabled||request.current) return;
    const controller=new AbortController();request.current=controller;
    setStatus("loading");setMatches([]);setMessage("");setPinMode(false);setPin(null);
    try {
      const params=new URLSearchParams({q:name});
      params.set("lat",String(nearby[0]));params.set("lon",String(nearby[1]));params.set("route",JSON.stringify(window.points));
      const response=await fetch(`/api/recommendations/search?${params}`,{signal:controller.signal,cache:"no-store"});
      const data=await response.json();
      if(!response.ok)throw new Error(typeof data?.error==="string"?data.error:"Unable to search. Please try again.");
      if(!Array.isArray(data?.places))throw new Error("Unable to search. Please try again.");
      if(controller.signal.aborted||request.current!==controller)return;
      setMatches(data.places.filter(isNamedPlace).filter((p:NamedPlace)=>p.source==="Geoapify"&&within(p)));
      setStatus("done");
    }catch(err){
      if(controller.signal.aborted||request.current!==controller)return;
      setStatus("error");setMessage(err instanceof Error?err.message:"Unable to search. Please try again.");
    }finally{
      if(request.current===controller)request.current=null;
    }
  }
  function select(place:NamedPlace) {
    if(!within(place))return;
    request.current?.abort();request.current=null;setMatches([]);setStatus("idle");
    setPinMode(false);setPin(null);setMessage("");onSelect(place);
  }

  if(value&&within(value))return <div className="named-place-selected">
    <div className="named-place-selected-title"><Check size={19} aria-hidden="true"/><strong>{value.name}</strong></div>
    {value.address&&<small>{value.address}</small>}
    <small>{value.source==="Map pin"?"Location selected on map":"Location found by Geoapify"} · {routePlaceLabel(window,value)}</small>
    <div className="named-place-actions">
      <a href={`https://www.openstreetmap.org/?mlat=${value.latitude}&mlon=${value.longitude}#map=17/${value.latitude}/${value.longitude}`} target="_blank" rel="noopener noreferrer"><MapPin size={16} aria-hidden="true"/> View on map</a>
      <button type="button" className="journey-secondary" disabled={disabled} onClick={()=>resetSearch(value.name)}>Change place</button>
    </div>
  </div>;

  if(!window)return <p role="status">The break location is unavailable. Plan your journey again.</p>;
  return <div className="named-place-picker">
    <small>Search within {STOP_SEARCH_KM} km before or after this break, close to your route.</small>
    <label><input aria-label="Place name" value={query} maxLength={160} autoComplete="off" disabled={disabled}
      placeholder="e.g. KFC" onChange={e=>resetSearch(e.target.value)}
      onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault();void search();}}}/></label>
    <button type="button" className="journey-secondary named-place-search" disabled={!validName||status==="loading"||disabled} onClick={()=>void search()}><Search size={17} aria-hidden="true"/> {status==="loading"?"Searching…":"Search place"}</button>
    {status==="loading"&&<small role="status">Finding matching places…</small>}
    {message&&<small role="status" className="named-place-message">{message}</small>}
    {status==="done"&&!matches.length&&!pinMode&&<small role="status">No matching places found within {STOP_SEARCH_KM} km of this break, near your route. Try a different name or choose the actual location on the map.</small>}
    {!!matches.length&&!pinMode&&<div className="named-place-results">
      <small role="status">Select the correct place.</small>
      {matches.map(p=><button type="button" className="named-place-result" key={p.id} disabled={disabled} onClick={()=>select(p)}>
        <MapPin size={18} aria-hidden="true"/><span><strong>{p.name}</strong>{p.address&&<small>{p.address}</small>}
          <small>{routePlaceLabel(window,p)}</small></span><span className="named-place-result-action">Select</span>
      </button>)}
    </div>}
    {validName&&status!=="loading"&&!pinMode&&<button className="named-place-fallback" type="button" disabled={disabled} onClick={()=>{setPinMode(true);setPin(null);}}>Can’t find it? Choose on map</button>}
    {pinMode&&<div className="place-pin-picker">
      <small>Tap the actual place near the highlighted route. The pin must be within {STOP_SEARCH_KM} km of the break and {ROUTE_BUFFER_KM} km of this route section.</small>
      <PlacePinMap centre={nearby} route={window.points.map(p=>[p[1],p[2]])} point={pin} onPick={point=>{if(routePlaceMatch(window,point)){setPin(point);setMessage("");}else{setPin(null);setMessage(`Choose a place within ${STOP_SEARCH_KM} km of this break and ${ROUTE_BUFFER_KM} km of the nearby route.`);}}}/>
      <div className="named-place-actions"><button type="button" className="journey-secondary" onClick={()=>{setPinMode(false);setPin(null);}}>Back to search</button>
        <button type="button" className="journey-secondary" disabled={!pin||disabled} onClick={()=>{if(pin)select({id:"map-pin",name,address:"",latitude:pin[0],longitude:pin[1],source:"Map pin"});}}>Use this location</button></div>
      </div>}
    <small className="named-place-credit">Search powered by <a href="https://www.geoapify.com/" target="_blank" rel="noopener noreferrer">Geoapify</a> · Map data © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap contributors</a></small>
  </div>;
}

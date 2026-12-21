

"use client";

import { MapContainer, Marker, Popup, Tooltip, TileLayer, Polyline, useMap } from "react-leaflet";
import L from "leaflet";
import { useEffect, useMemo, useState } from "react";
import { condition, weatherSections, sampledRoute, sampleKey, type WeatherSample } from "@/lib/journey-weather";
import type { JourneyEvent } from "@/lib/journey-events";
import { pointAtDistance } from "@/lib/journey-events";
import type { JourneyRoute } from "@/lib/journey-types";
import type { Place } from "@/lib/types";

import "leaflet/dist/leaflet.css";

type Props = {
  latitude: number;
  longitude: number;
  places: Place[];
  journey?: JourneyRoute;
  returnJourney?: JourneyRoute;
  weatherSamples?: WeatherSample[];
  dashedJourney?: boolean;
  events?: JourneyEvent[];
  selectedEvent?: string | null;
  onSelectEvent?: (id:string)=>void;
};

const attractionIcon = L.divIcon({
  className: "attraction-marker",
  html: '<div class="map-pin">📍</div>',
  iconSize: [32, 32],
  iconAnchor: [16, 28]
});

function FitJourney({journey,returnJourney}:{journey:JourneyRoute;returnJourney?:JourneyRoute}) {
  const map=useMap();
  useEffect(()=>{map.fitBounds(L.latLngBounds([...journey.geometry,...(returnJourney?.geometry ?? [])]),{padding:[30,30]});},[map,journey,returnJourney]);
  return null;
}
function MapLayout({ latitude, longitude }: Pick<Props, "latitude" | "longitude">) {
  const map = useMap();
  useEffect(() => {
    map.setView([latitude, longitude], map.getZoom());
  }, [map, latitude, longitude]);
  useEffect(() => {
    let frame = 0;
    const resize = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => map.invalidateSize({ pan: false }));
    };
    const observer = new ResizeObserver(resize);
    observer.observe(map.getContainer());
    resize();
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, [map]);
  return null;
}

function timeLabel(value:string){
  return new Date(value).toLocaleString("en-IN",{timeZone:"Asia/Kolkata",day:"numeric",month:"short",hour:"numeric",minute:"2-digit"})+" IST";
}
function range(values:(number|null)[],unit:string){
  const valid=values.filter((v):v is number=>v!==null&&Number.isFinite(v));
  if(!valid.length)return "—";
  const lo=Math.min(...valid),hi=Math.max(...valid);
  return `${Number(lo.toFixed(1))}${lo===hi?"":`–${Number(hi.toFixed(1))}`} ${unit}`;
}
function StopWeather({route,point,samples}:{route:JourneyRoute;point:[number,number];samples?:WeatherSample[]}){
  if(!samples)return null;
  const keys=new Set(route.checkpoints.filter(c=>c.point[0]===point[0]&&c.point[1]===point[1]).map(sampleKey));
  return <>{samples.filter(s=>keys.has(sampleKey(s))).map(s=><div key={sampleKey(s)}><strong>{timeLabel(s.arrival)}</strong><div>{condition(s.forecast).label}</div>{s.forecast&&<div>Temperature: {s.forecast.temperature??"—"} °C · Rain: {s.forecast.rain??"—"} %<br/>Wind: {s.forecast.wind??"—"} km/h · Visibility: {s.forecast.visibility===null?"—":(s.forecast.visibility/1000).toFixed(1)} km</div>}</div>)}</>;
}
function WeatherLayer({route,samples,dashed,wide}:{route:JourneyRoute;samples:WeatherSample[];dashed:boolean;wide:boolean}) {
  const map=useMap();
  const [,setView]=useState(0);
  useEffect(()=>{
    const update=()=>setView(v=>v+1);
    map.on("zoomend moveend resize",update);
    return ()=>{map.off("zoomend moveend resize",update);};
  },[map]);
  const sampled=useMemo(()=>sampledRoute(route,samples),[route,samples]);
  const sections=useMemo(()=>weatherSections(sampled,samples),[sampled,samples]);
  const lookup=useMemo(()=>new Map(samples.map(s=>[sampleKey(s),s])),[samples]);
  // Recompute only display density; never request weather on map movement.
  const visible=(()=>{
    const zoom=map.getZoom();
    const candidates=zoom>=10?sampled.checkpoints:sections.flatMap(s=>{
      if(!s.forecast)return [];
      const middle=(s.start.distanceKm+s.end.distanceKm)/2;
      const points=sampled.checkpoints.filter(c=>c.distanceKm>=s.start.distanceKm&&c.distanceKm<s.end.distanceKm&&Date.parse(c.arrival)>=Date.parse(s.start.arrival)&&Date.parse(c.arrival)<Date.parse(s.end.arrival)&&lookup.get(sampleKey(c))?.forecast);
      return points.length?[points.reduce((a,b)=>Math.abs(a.distanceKm-middle)<=Math.abs(b.distanceKm-middle)?a:b)]:[s.start];
    });
    const priority=(c:typeof candidates[number])=>{
      const f=lookup.get(sampleKey(c))?.forecast;
      return !f?0:f.code>=95?5:condition(f).color==="#dc4141"?4:condition(f).color==="#71818a"?3:condition(f).color==="#e58b35"?2:1;
    };
    const occupied:L.Point[]=[sampled.geometry[0],...sampled.stops.map(s=>s.point)].map(p=>map.latLngToContainerPoint(p));
    const chosen:typeof candidates=[];
    for(const c of [...candidates].sort((a,b)=>priority(b)-priority(a))){
      if(!lookup.get(sampleKey(c))?.forecast||!map.getBounds().contains(c.point))continue;
      const pixel=map.latLngToContainerPoint(c.point);
      if(occupied.some(p=>p.distanceTo(pixel)<(zoom>=10?34:52)))continue;
      occupied.push(pixel);chosen.push(c);
    }
    return chosen;
  })();
  return <>
    {sections.length===0&&<Polyline positions={sampled.geometry} pathOptions={{color:"#aab5bd",weight:wide?9:5,dashArray:"8 8"}}/>}
    {sections.map((s,i)=><Polyline key={i} positions={s.points} pathOptions={{color:condition(s.forecast).color,weight:wide?9:6,dashArray:dashed||!s.forecast?"8 8":undefined}}>
      <Popup><strong>{condition(s.forecast).label}</strong><div>{s.start.distanceKm.toFixed(1)}–{s.end.distanceKm.toFixed(1)} km · {dashed?"Return":"Outbound"}</div>
      <div>{timeLabel(s.start.arrival)} – {timeLabel(s.end.arrival)}</div>
      {s.forecast&&<div>Temperature: {range(s.forecasts.map(f=>f.temperature),"°C")}<br/>Rain probability: {range(s.forecasts.map(f=>f.rain),"%")}<br/>Wind: {range(s.forecasts.map(f=>f.wind),"km/h")}<br/>Visibility: {range(s.forecasts.map(f=>f.visibility===null?null:f.visibility/1000),"km")}<br/>Section samples: {s.forecasts.length}</div>}
      <small>Estimated conditions between sampled checkpoints.</small></Popup>
    </Polyline>)}
    {visible.map(c=>{
      const f=lookup.get(sampleKey(c))?.forecast;
      if(!f)return null;
      const matching=sampled.checkpoints.filter(p=>p.point[0]===c.point[0]&&p.point[1]===c.point[1]).map(p=>lookup.get(sampleKey(p))).filter((s):s is WeatherSample=>!!s);
      return <Marker key={sampleKey(c)} position={c.point} zIndexOffset={-100} icon={L.divIcon({className:"journey-weather-marker",html:condition(f).icon,iconSize:[26,26],iconAnchor:[13,13]})}><Popup><strong>{c.distanceKm.toFixed(1)} km · {dashed?"Return":"Outbound"}</strong>{matching.map(s=><div key={sampleKey(s)}><strong>{timeLabel(s.arrival)}</strong><div>{condition(s.forecast).label}</div>{s.forecast&&<div>Temperature: {s.forecast.temperature??"—"} °C<br/>Rain probability: {s.forecast.rain??"—"} %<br/>Precipitation: {s.forecast.precipitation??"—"} mm<br/>Wind: {s.forecast.wind??"—"} km/h<br/>Visibility: {s.forecast.visibility===null?"—":(s.forecast.visibility/1000).toFixed(1)} km</div>}</div>)}</Popup></Marker>;
    })}
  </>;
}
const eventColors={start:'#176b64',destination:'#2563eb',break:'#b77b32',overnight:'#7656a8',attraction:'#168a96',fuel:'#71818a',stop:'#176b64',resume:'#176b64'};
function markerArt(e:JourneyEvent,number:number){
 const color=eventColors[e.kind];
 if(e.kind==='destination')return `<svg viewBox="0 0 36 44" width="36" height="44"><path d="M18 42C12 33 2 25 2 18a16 16 0 1 1 32 0c0 7-10 15-16 24Z" fill="${color}" stroke="white" stroke-width="2"/><circle cx="18" cy="18" r="5" fill="white"/></svg>`;
 const glyph=e.kind==='start'?'<path d="M12 26V9h13l-4 6h-9"/>':e.kind==='overnight'?'<path d="M8 25V12m0 9h20v5M8 17h20v4M12 17v-5h6v5"/>':e.kind==='attraction'?'<path d="M8 13h5l2-3h7l2 3h4v13H8Z"/><circle cx="18" cy="19" r="4"/>':e.kind==='fuel'?'<path d="M10 28V8h13v20M8 28h17M13 11h7v7h-7ZM23 17h3v7h3V13l-4-4"/>':'<circle cx="18" cy="18" r="4"/>';
 return `<svg viewBox="0 0 36 36" width="36" height="36"><circle cx="18" cy="18" r="15" fill="${e.suggested?'#fff3df':color}" stroke="${e.suggested?color:'white'}" stroke-width="2.5"/>${e.kind==='break'?`<text x="18" y="23" text-anchor="middle" font-size="14" font-weight="700" fill="${color}">${number}</text>`:`<g fill="none" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${glyph}</g>`}</svg>`;
}
function EventMarkers({events,selected,onSelect,samples}:{events:JourneyEvent[];selected?:string|null;onSelect?:(id:string)=>void;samples?:WeatherSample[]}){
 const map=useMap();
 const [,refresh]=useState(0);
 useEffect(()=>{
  // Coalesce Leaflet events outside React's render/commit cycle.
  const signature=()=>{const c=map.getCenter(),s=map.getSize();return `${c.lat}:${c.lng}:${map.getZoom()}:${s.x}:${s.y}`;};
  let previous=signature();
  let frame:number|null=null;
  const update=()=>{
   if(frame!==null)return;
   frame=requestAnimationFrame(()=>{
    frame=null;
    const next=signature();
    if(next!==previous){previous=next;refresh(v=>v+1);}
   });
  };
  map.on('zoomend moveend resize',update);
  return ()=>{map.off('zoomend moveend resize',update);if(frame!==null)cancelAnimationFrame(frame);};
 },[map]);
 const active=events.find(e=>e.id===selected);
 const lat=active?.point[0],lon=active?.point[1];
 useEffect(()=>{if(lat!==undefined&&lon!==undefined)map.panTo([lat,lon],{animate:false});},[map,lat,lon,selected]);
 const visible=events.filter(e=>e.kind!=='resume'&&!(e.suggested&&e.detail.includes('Before departure')));
 const numbers=new Map(visible.filter(e=>e.kind==='break').map((e,i)=>[e.id,i+1]));
 const priority=(e:JourneyEvent)=>e.kind==='start'||e.kind==='destination'?0:e.id===selected?1:2;
 const groups:{event:JourneyEvent;members:JourneyEvent[];pixel:L.Point}[]=[];
 for(const e of [...visible].sort((a,b)=>priority(a)-priority(b))){
  const pixel=map.latLngToContainerPoint(e.point);
  const near=groups.find(g=>g.pixel.distanceTo(pixel)<38);
  if(near)near.members.push(e);else groups.push({event:e,members:[e],pixel});
 }
 // Reserve marker space first, then place labels only where they fit.
 const occupied=groups.map(g=>({x:g.pixel.x-20,y:g.pixel.y-44,w:40,h:64}));
 const size=map.getSize();
 return <>{groups.map(({event:e,members,pixel})=>{
  const endpoint=e.kind==='start'||e.kind==='destination';
  const duration=e.detail.match(/\d+ min/)?.[0];
  const label=e.title+(duration?' · '+duration:'')+(members.length>1&&!endpoint?' +'+(members.length-1):'');
  const w=Math.min(210,Math.max(80,label.length*7+16)),h=26;
  const candidates=[{x:pixel.x+23,y:pixel.y-13},{x:pixel.x-w-23,y:pixel.y-13},{x:pixel.x-w/2,y:pixel.y+23},{x:pixel.x-w/2,y:pixel.y-72}];
  const position=candidates.find(r=>r.x>=4&&r.y>=4&&r.x+w<=size.x-4&&r.y+h<=size.y-4&&!occupied.some(o=>r.x<o.x+o.w&&r.x+w>o.x&&r.y<o.y+o.h&&r.y+h>o.y));
  if(position)occupied.push({...position,w,h});
  const selectedGroup=members.some(x=>x.id===selected);
  const icon=L.divIcon({className:'journey-event-marker-v2'+(selectedGroup?' is-selected':''),html:markerArt(e,numbers.get(e.id)??0)+(members.length>1?`<b class="journey-marker-count">+${members.length-1}</b>`:''),iconSize:e.kind==='destination'?[36,44]:[36,36],iconAnchor:e.kind==='destination'?[18,42]:[18,18]});
  return <Marker key={e.id} position={e.point} icon={icon} title={label} zIndexOffset={endpoint?1500:selectedGroup?1200:500} eventHandlers={{click:()=>onSelect?.(members.find(x=>x.id===selected)?.id??e.id)}}>
   {position&&<Tooltip permanent direction="right" offset={[position.x-pixel.x,position.y-pixel.y+h/2]} className="journey-event-label" opacity={1}>{label}</Tooltip>}
   <Popup autoPan={false}>{members.map(x=><div key={x.id}><button type="button" onClick={()=>onSelect?.(x.id)}>{x.title} — {x.detail}</button><div>Estimated: {timeLabel(x.arrival)}{x.end?` – ${timeLabel(x.end)}`:''}</div>{!x.suggested&&<StopWeather route={x.route} point={x.point} samples={samples}/>}</div>)}</Popup>
  </Marker>;
 })}</>;
}
function DirectionArrows({route}:{route:JourneyRoute}){
 return <>{[.2,.4,.6,.8].map(f=>{const a=pointAtDistance(route,route.distanceKm*f),b=pointAtDistance(route,route.distanceKm*Math.min(1,f+.002));if(!a||!b)return null;const angle=Math.atan2((b[1]-a[1])*Math.cos(a[0]*Math.PI/180),b[0]-a[0])*180/Math.PI;return <Marker key={f} position={a} interactive={false} keyboard={false} icon={L.divIcon({className:'journey-direction-arrow',html:`<span style="transform:rotate(${angle}deg)">▲</span>`,iconSize:[16,16],iconAnchor:[8,8]})}/>;})}</>;
}
export default function MapView({
  latitude,
  longitude,
  places, journey, returnJourney, weatherSamples, dashedJourney=false, events, selectedEvent, onSelectEvent
}: Props) {
  return (
    <MapContainer
      center={[latitude, longitude]}
      zoom={12}
      scrollWheelZoom
      className="map-container"
    >
      <MapLayout latitude={latitude} longitude={longitude} />
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />

      {journey && <><FitJourney journey={journey} returnJourney={returnJourney}/>{weatherSamples?<WeatherLayer route={journey} samples={weatherSamples} dashed={dashedJourney} wide={!!returnJourney}/>:<Polyline positions={journey.geometry} pathOptions={{color:dashedJourney?"#5579ba":"#176b64",weight:returnJourney?8:5,dashArray:dashedJourney?"8 8":undefined}}/>}<DirectionArrows route={journey}/></>}
      {returnJourney && <>{weatherSamples?<WeatherLayer route={returnJourney} samples={weatherSamples} dashed wide={false}/>:<Polyline positions={returnJourney.geometry} pathOptions={{color:"#5579ba",weight:4,dashArray:"8 8"}}/>}<DirectionArrows route={returnJourney}/></>}
      {events&&<EventMarkers events={events} selected={selectedEvent} onSelect={onSelectEvent} samples={weatherSamples}/>}
      {!journey && <Marker position={[latitude, longitude]}>
        <Popup>Your selected location</Popup>
      </Marker>}

      {places.map((place) => (
        <Marker
          key={place.id}
          position={[place.latitude, place.longitude]}
          icon={attractionIcon}
        >
          <Popup>
            <strong>{place.name}</strong>
            <br />
            {place.category}
            <br />
            {place.distance} km away
          </Popup>
        </Marker>
      ))}
    </MapContainer>
  );
}


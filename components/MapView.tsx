

"use client";

import { MapContainer, Marker, Popup, TileLayer, Polyline, useMap } from "react-leaflet";
import L from "leaflet";
import { useEffect, useMemo, useState } from "react";
import { condition, weatherSections, sampledRoute, sampleKey, type WeatherSample } from "@/lib/journey-weather";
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
export default function MapView({
  latitude,
  longitude,
  places, journey, returnJourney, weatherSamples, dashedJourney=false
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

      {journey && <><FitJourney journey={journey} returnJourney={returnJourney}/>{weatherSamples?<WeatherLayer route={journey} samples={weatherSamples} dashed={dashedJourney} wide={!!returnJourney}/>:<Polyline positions={journey.geometry} pathOptions={{color:dashedJourney?"#5579ba":"#176b64",weight:returnJourney?8:5,dashArray:dashedJourney?"8 8":undefined}}/>}<Marker position={journey.geometry[0]}><Popup>Journey start<StopWeather route={journey} point={journey.geometry[0]} samples={weatherSamples}/></Popup></Marker>{journey.stops.map((s,i)=><Marker key={i} position={s.point}><Popup>{s.name}<br/>{s.distanceKm.toFixed(1)} km<StopWeather route={journey} point={s.point} samples={weatherSamples}/></Popup></Marker>)}</>}
      {returnJourney && <>{weatherSamples?<WeatherLayer route={returnJourney} samples={weatherSamples} dashed wide={false}/>:<Polyline positions={returnJourney.geometry} pathOptions={{color:"#5579ba",weight:4,dashArray:"8 8"}}/>}{returnJourney.stops.map((s,i)=><Marker key={`return-${i}`} position={s.point}><Popup>Return: {s.name}<br/>{s.distanceKm.toFixed(1)} km<StopWeather route={returnJourney} point={s.point} samples={weatherSamples}/></Popup></Marker>)}</>}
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


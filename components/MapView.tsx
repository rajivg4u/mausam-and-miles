

"use client";

import { MapContainer, Marker, Popup, TileLayer, Polyline, useMap } from "react-leaflet";
import L from "leaflet";
import { useEffect } from "react";
import { condition, weatherSegments, type WeatherSample } from "@/lib/journey-weather";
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

function WeatherLayer({route,samples,dashed,wide}:{route:JourneyRoute;samples:WeatherSample[];dashed:boolean;wide:boolean}) {
  const segments=weatherSegments(route,samples);
  return <>{segments.map((s,i)=><Polyline key={i} positions={s.points} pathOptions={{color:condition(s.forecast).color,weight:wide?9:5,dashArray:dashed||!s.forecast?"8 8":undefined}}/>)}{route.checkpoints.map((c,i)=>{
    const matching=samples.filter(s=>s.point[0]===c.point[0]&&s.point[1]===c.point[1]&&route.checkpoints.some(p=>p.arrival===s.arrival&&p.point[0]===s.point[0]&&p.point[1]===s.point[1]));
    if(route.checkpoints.findIndex(p=>p.point[0]===c.point[0]&&p.point[1]===c.point[1])!==i)return null;
    const f=matching.find(s=>s.forecast)?.forecast??null;
    if(!f)return null;
    return <Marker key={i} position={c.point} zIndexOffset={100} icon={L.divIcon({className:'journey-weather-marker',html:condition(f).icon,iconSize:[26,26],iconAnchor:[13,13]})}><Popup><strong>{c.distanceKm.toFixed(1)} km · {dashed?'Return':'Outbound'}</strong>{matching.map((s,j)=><div key={j}><strong>{new Date(s.arrival).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})} IST</strong><div>{condition(s.forecast).label}</div>{s.forecast&&<div>Temperature: {s.forecast.temperature??'—'} °C<br/>Rain probability: {s.forecast.rain??'—'} %<br/>Precipitation: {s.forecast.precipitation??'—'} mm<br/>Wind: {s.forecast.wind??'—'} km/h<br/>Visibility: {s.forecast.visibility===null?'—':(s.forecast.visibility/1000).toFixed(1)} km</div>}</div>)}{!matching.length&&<div>Forecast unavailable</div>}</Popup></Marker>;
  })}</>;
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

      {journey && <><FitJourney journey={journey} returnJourney={returnJourney}/>{weatherSamples?<WeatherLayer route={journey} samples={weatherSamples} dashed={dashedJourney} wide={!!returnJourney}/>:<Polyline positions={journey.geometry} pathOptions={{color:dashedJourney?"#5579ba":"#176b64",weight:returnJourney?8:5,dashArray:dashedJourney?"8 8":undefined}}/>}<Marker position={journey.geometry[0]}><Popup>Journey start</Popup></Marker>{journey.stops.map((s,i)=><Marker key={i} position={s.point}><Popup>{s.name}<br/>{s.distanceKm.toFixed(1)} km</Popup></Marker>)}</>}
      {returnJourney && <>{weatherSamples?<WeatherLayer route={returnJourney} samples={weatherSamples} dashed wide={false}/>:<Polyline positions={returnJourney.geometry} pathOptions={{color:"#5579ba",weight:4,dashArray:"8 8"}}/>}{returnJourney.stops.map((s,i)=><Marker key={`return-${i}`} position={s.point}><Popup>Return: {s.name}<br/>{s.distanceKm.toFixed(1)} km</Popup></Marker>)}</>}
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


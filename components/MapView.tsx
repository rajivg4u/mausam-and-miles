

"use client";

import { MapContainer, Marker, Popup, TileLayer, Polyline, useMap } from "react-leaflet";
import L from "leaflet";
import { useEffect } from "react";
import type { JourneyRoute } from "@/lib/journey-types";
import type { Place } from "@/lib/types";

import "leaflet/dist/leaflet.css";

type Props = {
  latitude: number;
  longitude: number;
  places: Place[];
  journey?: JourneyRoute;
  returnJourney?: JourneyRoute;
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

export default function MapView({
  latitude,
  longitude,
  places, journey, returnJourney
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

      {journey && <><FitJourney journey={journey} returnJourney={returnJourney}/><Polyline positions={journey.geometry} pathOptions={{color:"#176b64",weight:returnJourney?8:5}}/><Marker position={journey.geometry[0]}><Popup>Journey start</Popup></Marker>{journey.stops.map((s,i)=><Marker key={i} position={s.point}><Popup>{s.name}<br/>{s.distanceKm.toFixed(1)} km</Popup></Marker>)}</>}
      {returnJourney && <><Polyline positions={returnJourney.geometry} pathOptions={{color:"#5579ba",weight:4,dashArray:"8 8"}}/>{returnJourney.stops.map((s,i)=><Marker key={`return-${i}`} position={s.point}><Popup>Return: {s.name}<br/>{s.distanceKm.toFixed(1)} km</Popup></Marker>)}</>}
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


"use client";
import { useRef } from "react";
import type { Map as LeafletMap } from "leaflet";
import { CircleMarker, MapContainer, Polyline, TileLayer, useMapEvents } from "react-leaflet";
import type { RoutePoint } from "@/lib/journey-types";

function PickOnMap({onPick}:{onPick:(point:RoutePoint)=>void}) {
  useMapEvents({ click: e => onPick([e.latlng.lat, e.latlng.lng]) });
  return null;
}

export default function PlacePinMap({centre, route, point, onPick}:{
  centre?:RoutePoint; route?:RoutePoint[]; point:RoutePoint|null; onPick:(point:RoutePoint)=>void;
}) {
  const map=useRef<LeafletMap|null>(null);
  return <div className="place-pin-map-wrap">
    <MapContainer ref={map} center={centre??[22,79]} zoom={centre?11:5} scrollWheelZoom={false}
      className="place-pin-map" aria-label="Select actual place location">
      <TileLayer attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"/>
      {!!route?.length&&<Polyline positions={route} pathOptions={{color:"#176b64",weight:5,interactive:false}}/>}
      <PickOnMap onPick={onPick}/>
      {point&&<CircleMarker center={point} radius={8} pathOptions={{color:"#ffffff",weight:3,fillColor:"#176b64",fillOpacity:1}}/>}
    </MapContainer>
    <button className="journey-secondary" type="button" onClick={()=>{
      // A keyboard user can pan the map, then select its centre.
      const centre=map.current?.getCenter();
      if(centre)onPick([centre.lat,centre.lng]);
    }}>Place pin at map centre</button>
  </div>;
}

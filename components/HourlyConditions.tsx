"use client";

import { Sun, Moon, Cloud, CloudSun, CloudMoon, CloudRain, CloudFog, CloudSnow, CloudLightning } from "lucide-react";
import type { WeatherData, WeatherHour } from "@/lib/types";
import { forecastHourLabel, forecastLocalHour, forecastCurrentTimeLabel } from "@/lib/hourly-weather";
import { getWeatherDescription } from "@/lib/recommendations";

function HourIcon({hour}:{hour:Pick<WeatherHour,"code"|"isDay">}) {
  const code=hour.code;
  if(code==null) return <span aria-label="Conditions unavailable">—</span>;
  const Icon=code===0
    ? hour.isDay===false?Moon:hour.isDay===true?Sun:Cloud
    : code===3?Cloud : [1,2].includes(code)?(hour.isDay===false?CloudMoon:CloudSun)
    : [45,48].includes(code)?CloudFog
    : [51,53,55,56,57,61,63,65,66,67,80,81,82].includes(code)?CloudRain
    : [71,73,75,77,85,86].includes(code)?CloudSnow
    : [95,96,99].includes(code)?CloudLightning : Cloud;
  const label=code===0&&hour.isDay===false?"Clear night":getWeatherDescription(code);
  return <span title={label} aria-label={label}><Icon size={19} aria-hidden="true"/></span>;
}

export default function HourlyConditions({weather,temperature,now}:{weather:WeatherData;temperature:(value:number)=>number;now:number}) {
  const currentHour=forecastLocalHour(now,weather.utcOffsetSeconds);
  const currentTime=forecastCurrentTimeLabel(now,weather.utcOffsetSeconds);
  const hours=weather.hourly.filter(hour=>currentHour!==null&&hour.time>currentHour);
  const day=(currentHour??weather.hourlyStart??"").slice(0,10);
  return <section className="section-block">
    <div className="section-heading">
      <div>
        <div className="eyebrow">NOW + NEXT 12 HOURS</div>
        <h2>Hourly conditions</h2>
      </div>
    </div>
    <div className="hourly-list">
      <div className="hour-card hour-card--current">
        <span className="hour-card-now">Now</span>
        <span>{currentTime||"Time unavailable"}</span>
        <HourIcon hour={weather.current}/>
        <strong>{temperature(weather.current.temperature)}°</strong>
        <small>Feels like {temperature(weather.current.feelsLike)}°</small>
      </div>
      {hours.map(hour=><div className="hour-card" key={hour.time}>
        <span>{forecastHourLabel(hour.time)}</span>
        {day&&hour.time.slice(0,10)!==day&&<small>Tomorrow</small>}
        <HourIcon hour={hour}/>
        <strong>{temperature(hour.temperature)}°</strong>
        <small>{hour.rainProbability==null?"Rain unavailable":`${hour.rainProbability}% rain`}</small>
      </div>)}
    </div>
    {hours.length===0&&<p role="status" className="muted">Hourly forecast is temporarily unavailable. Refresh weather to try again.</p>}
  </section>;
}

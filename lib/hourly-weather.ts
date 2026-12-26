import type { WeatherHour } from "./types";

const HOUR_MS = 3600000;
const HOUR_COUNT = 12;
const LOCAL_HOUR = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):00$/;

// Open-Meteo returns local ISO wall-clock timestamps with a fixed
// utc_offset_seconds for the response. Do not parse these using the
// execution host's or browser's local time zone.
export function forecastLocalMinute(now: number, offsetSeconds: number): string | null {
  if (!Number.isFinite(now) || !Number.isInteger(offsetSeconds) ||
      Math.abs(offsetSeconds) > 18 * 3600) return null;
  const local = new Date(now + offsetSeconds * 1000);
  if (!Number.isFinite(local.getTime())) return null;
  return local.toISOString().slice(0,16);
}

export function forecastLocalHour(now: number, offsetSeconds: number): string | null {
  const minute = forecastLocalMinute(now, offsetSeconds);
  return minute === null ? null : minute.slice(0,13) + ":00";
}

export function forecastCurrentTimeLabel(now: number, offsetSeconds: number): string {
  const minute = forecastLocalMinute(now, offsetSeconds);
  if (minute === null) return "";
  const hour = Number(minute.slice(11,13));
  return `${hour % 12 || 12}:${minute.slice(14,16)} ${hour < 12 ? "am" : "pm"}`;
}

type ProviderHours = {
  time: string[];
  temperature_2m: (number | null)[];
  precipitation_probability: (number | null)[];
  weather_code?: (number | null)[];
  is_day?: (number | null)[];
};

export function selectNextForecastHours(data: ProviderHours, offsetSeconds: number, now = Date.now()) {
  const start = forecastLocalHour(now, offsetSeconds);
  const end = forecastLocalHour(now + HOUR_COUNT * HOUR_MS, offsetSeconds);
  if (!start || !end || !Array.isArray(data?.time) ||
      !Array.isArray(data.temperature_2m) || !Array.isArray(data.precipitation_probability)) {
    throw new Error("Invalid hourly forecast");
  }
  const hours = new Map<string, WeatherHour>();
  for (let index = 0; index < data.time.length; index++) {
    const time = data.time[index];
    if (typeof time !== "string" || !LOCAL_HOUR.test(time) ||
        time <= start || time > end || hours.has(time)) continue;
    const temperature = data.temperature_2m[index];
    if (typeof temperature !== "number" || !Number.isFinite(temperature)) continue;
    const rain = data.precipitation_probability[index];
    const code = data.weather_code?.[index];
    const day = data.is_day?.[index];
    hours.set(time, {
      time,
      temperature,
      rainProbability: typeof rain === "number" && Number.isFinite(rain) && rain >= 0 && rain <= 100 ? rain : null,
      code: typeof code === "number" && Number.isFinite(code) ? code : null,
      isDay: day === 0 ? false : day === 1 ? true : null
    });
  }
  return { start, hours: [...hours.values()].sort((a,b) => a.time.localeCompare(b.time)) };
}

export function forecastHourLabel(time: string) {
  if (!LOCAL_HOUR.test(time)) return "";
  const hour = Number(time.slice(11,13));
  return `${hour % 12 || 12} ${hour < 12 ? "am" : "pm"}`;
}

export function isForecastHourStale(start: string, offsetSeconds: number, now = Date.now()) {
  const currentHour = forecastLocalHour(now, offsetSeconds);
  return LOCAL_HOUR.test(start) && currentHour !== null && currentHour > start;
}

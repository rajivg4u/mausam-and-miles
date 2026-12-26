import { requireApiUser } from "@/lib/supabase/require-user";
import { createServerTiming } from "@/lib/server-timing";
import { selectNextForecastHours } from "@/lib/hourly-weather";


import { NextRequest, NextResponse } from "next/server";

export async function GET(request: NextRequest) {
  const timing = createServerTiming();
  const denied = await requireApiUser("weather", timing);
  if (denied) return denied;
  const { searchParams } = new URL(request.url);

  const latitude = Number(searchParams.get("lat"));
  const longitude = Number(searchParams.get("lon"));

  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    return timing.finish(NextResponse.json(
      { error: "Valid latitude and longitude are required." },
      { status: 400 }
    ));
  }

  try {
    const url = new URL("https://api.open-meteo.com/v1/forecast");

    url.search = new URLSearchParams({
      latitude: String(latitude),
      longitude: String(longitude),
      current: [
        "temperature_2m",
        "relative_humidity_2m",
        "apparent_temperature",
        "is_day",
        "precipitation",
        "weather_code",
        "wind_speed_10m"
      ].join(","),
      hourly: [
        "temperature_2m",
        "precipitation_probability",
        "weather_code",
        "is_day"
      ].join(","),
      daily: [
        "weather_code",
        "temperature_2m_max",
        "temperature_2m_min",
        "precipitation_probability_max"
      ].join(","),
      timezone: "auto",
      forecast_days: "7"
    }).toString();

    const data = await timing.measure("forecast", async () => {
      const response = await fetch(url.toString(), {
        next: { revalidate: 900 }
      });
      if (!response.ok) throw new Error("Weather provider unavailable");
      return response.json();
    });

    // The current observation is separate from the next 12 hourly forecasts.
    const hourly = selectNextForecastHours(data.hourly, data.utc_offset_seconds);
    const weather = {
      current: {
        temperature: data.current.temperature_2m,
        feelsLike: data.current.apparent_temperature,
        humidity: data.current.relative_humidity_2m,
        windSpeed: data.current.wind_speed_10m,
        code: data.current.weather_code,
        isDay: data.current.is_day === 1
      },
      hourly: hourly.hours,
      hourlyStart: hourly.start,
      utcOffsetSeconds: data.utc_offset_seconds,
      daily: data.daily.time.map(
        (date: string, index: number) => ({
          date,
          max: data.daily.temperature_2m_max[index],
          min: data.daily.temperature_2m_min[index],
          rain: data.daily.precipitation_probability_max[index] ?? 0,
          code: data.daily.weather_code[index]
        })
      )
    };

    return timing.finish(NextResponse.json(weather));
  } catch {
    return timing.finish(NextResponse.json(
      { error: "Unable to retrieve weather information." },
      { status: 502 }
    ));
  }
}


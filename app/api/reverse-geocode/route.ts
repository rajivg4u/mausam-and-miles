import { requireApiUser } from "@/lib/supabase/require-user";

import { NextRequest, NextResponse } from "next/server";

// Ignore blanks/non-string address fields without exposing a street or house name.
function firstName(...values: unknown[]): string {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

export async function GET(request: NextRequest) {
  const denied = await requireApiUser("reverse-geocode");
  if (denied) return denied;
  const params = new URL(request.url).searchParams;
  const lat = Number(params.get("lat"));
  const lon = Number(params.get("lon"));

  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lon) ||
    lat < -90 ||
    lat > 90 ||
    lon < -180 ||
    lon > 180 ||
    !params.has("lat") ||
    !params.has("lon")
  ) {
    return NextResponse.json(
      { error: "Invalid coordinates." },
      { status: 400 }
    );
  }

  try {
    const url = new URL(
      "https://nominatim.openstreetmap.org/reverse"
    );

    url.search = new URLSearchParams({
      lat: String(lat),
      lon: String(lon),
      format: "json",
      addressdetails: "1",
      zoom: "18",
      layer: "address",
      "accept-language": "en",
    }).toString();

    const response = await fetch(url.toString(), {
      headers: {
        "User-Agent": "MausamAndMiles/1.0 (travel weather application)",
        Accept: "application/json",
      },
      cache: "no-store",
    });

    if (!response.ok) {
      throw new Error("Reverse geocoding failed");
    }

    const data = await response.json();
    const address = data.address ?? {};

    // Prefer the most specific named locality supplied by the provider;
    // a suburb can contain several different neighbourhoods or quarters.
    const locality = firstName(
      address.neighbourhood,
      address.quarter,
      address.suburb,
      address.city_district,
      address.city,
      address.town,
      address.village,
      address.hamlet,
      address.municipality,
      address.county,
      address.state_district
    );

    const city = firstName(
      address.city, address.town, address.village, address.hamlet,
      address.municipality, address.county
    );
    const name = locality || city || "Current location";
    const region = [city, firstName(address.state)]
      .filter(
        (value, index, values) =>
          value && value !== name && values.indexOf(value) === index
      )
      .join(", ");

    return NextResponse.json({
      name,
      state: region,
      country: firstName(address.country),
      latitude: lat,
      longitude: lon,
    });
  } catch (error) {
    console.error("Reverse geocoding error:", error);

    return NextResponse.json(
      { error: "Unable to identify location." },
      { status: 502 }
    );
  }
}

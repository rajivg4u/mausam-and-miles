import { requireApiUser } from "@/lib/supabase/require-user";
import { createServerTiming } from "@/lib/server-timing";
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

export const runtime = "nodejs";
export const maxDuration = 30;

type Place = {
  id: number; name: string; category: string;
  latitude: number; longitude: number; distance: number;
  website?: string; fee?: string;
};
type Discovery = {
  status: "pending" | "complete" | "delayed" | "unsupported";
  progress: number | null;
};
function dbClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Missing Supabase server configuration");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

type DB = ReturnType<typeof dbClient>;
function jsonPlaces(places: Place[], discovery: Discovery) {
  const headers: Record<string, string> = {
    "Cache-Control": "private, no-store", "X-Attractions-Discovery": discovery.status,
  };
  if (discovery.progress !== null) headers["X-Attractions-Progress"] = String(discovery.progress);
  return NextResponse.json(places, { headers });
}
async function nearby(db: DB, lat: number, lon: number, radius: number): Promise<Place[]> {
  const { data, error } = await db.rpc("nearby_attractions", {
    p_lat: lat, p_lon: lon, p_radius_km: radius, p_limit: 100,
  });
  if (error) throw error;
  return (data ?? []).map((p: Place) => ({ ...p, website: p.website ?? undefined, fee: p.fee ?? undefined }));
}

function isStatus(value: unknown): value is Discovery["status"] {
  return value === "pending" || value === "complete" || value === "delayed" || value === "unsupported";
}
async function enqueue(db: DB, lat: number, lon: number, radius: number): Promise<Discovery> {
  const args = { p_lat: lat, p_lon: lon, p_radius_km: radius };
  const { data, error } = await db.rpc("enqueue_geoapify_attractions_with_progress", args);

  // Deployment safety: if the additive migration isn't applied yet, preserve
  // the original discovery behavior, but never fabricate stage progress.
  if (error?.code === "PGRST202" || error?.code === "42883") {
    const legacy = await db.rpc("enqueue_geoapify_attractions", args);
    if (!legacy.error && isStatus(legacy.data)) {
      return { status: legacy.data, progress: legacy.data === "complete" ? 100 : null };
    }
    return { status: "delayed", progress: null };
  }
  if (error) {
    console.warn("Attraction queue unavailable:", error.code);
    return { status: "delayed", progress: null };
  }
  const row = Array.isArray(data) && data.length === 1 ? data[0] : null;
  if (!row || !isStatus(row.discovery_status)) return { status: "delayed", progress: null };
  const status = row.discovery_status;
  const done = row.completed_stages;
  const valid = row.total_stages === 3 && Number.isInteger(done) && done >= 0 &&
    (status === "complete" ? done === 3 : status !== "unsupported" && done < 3);
  return { status, progress: valid ? Math.round(done * 100 / 3) : null };
}

export async function GET(request: NextRequest) {
  const timing = createServerTiming();
  const denied = await requireApiUser("places", timing);
  if (denied) return denied;
  const params = request.nextUrl.searchParams;
  const latRaw = params.get("lat");
  const lonRaw = params.get("lon");
  const lat = latRaw === null ? NaN : Number(latRaw);
  const lon = lonRaw === null ? NaN : Number(lonRaw);
  const radiusKm = Number(params.get("radius") ?? 10);
  if (!Number.isFinite(lat) || lat < -90 || lat > 90 ||
      !Number.isFinite(lon) || lon < -180 || lon > 180 ||
      ![5, 10, 20, 30].includes(radiusKm)) {
    return timing.finish(NextResponse.json({ error: "Invalid location or search radius." }, { status: 400 }));
  }
  try {
    const db = dbClient();
    const discovery = await timing.measure("discovery", () => enqueue(db, lat, lon, radiusKm));
    // Read places AFTER checking the queue; if a worker marked discovery
    // complete, the corresponding committed places are included in this read.
    const places = await timing.measure("attractions", () => nearby(db, lat, lon, radiusKm));
    return timing.finish(jsonPlaces(places, discovery));
  } catch {
    console.error("Attractions database unavailable");
    return timing.finish(NextResponse.json({ error: "Nearby attractions are temporarily unavailable." }, { status: 503 }));
  }
}

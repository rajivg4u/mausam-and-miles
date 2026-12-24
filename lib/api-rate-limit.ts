// Server-only application rate limiter.
import "server-only";
import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";

export type ApiRateScope =
  | "journey-route" | "journey-weather" | "nearby-recommendations"
  | "geocode" | "weather" | "places" | "contribution" | "reverse-geocode";

const headers = { "Cache-Control": "private, no-store" };
const unavailable = () => NextResponse.json(
  { error: "Service temporarily unavailable. Please try again shortly." },
  { status: 503, headers }
);

// userId must come from a verified Supabase getUser() result, never request data.
export async function checkApiRateLimit(userId: string, scope: ApiRateScope): Promise<NextResponse | null> {
  return consumeRateLimit(userId, scope);
}

// Batch cost is computed by the server from validated unique lookups, never supplied by clients.
export async function checkNearbyBatchRateLimit(userId: string, cost: number): Promise<NextResponse | null> {
  if (!Number.isInteger(cost) || cost < 1 || cost > 15) return unavailable();
  return consumeRateLimit(userId, "nearby-recommendations", cost);
}
async function consumeRateLimit(userId: string, scope: ApiRateScope, cost?: number): Promise<NextResponse | null> {
  try {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) return unavailable();

    const db = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        // Bound the extra network call. Do not proceed on timeout/failure.
        fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(5000) }),
      },
    });
    const { data, error } = cost === undefined
      ? await db.rpc("consume_api_rate_limit", { p_user_id: userId, p_scope: scope })
      : await db.rpc("consume_nearby_batch_rate_limit", { p_user_id: userId, p_cost: cost });
    const decision = Array.isArray(data) && data.length === 1 ? data[0] : null;
    if (error || !decision || typeof decision.allowed !== "boolean" ||
        !Number.isInteger(decision.retry_after_seconds) ||
        decision.retry_after_seconds < 0 || decision.retry_after_seconds > 3600 ||
        (decision.allowed ? decision.retry_after_seconds !== 0 : decision.retry_after_seconds < 1)) {
      // No user identifier, request details, credentials or raw provider error.
      console.warn("API rate limiter unavailable", scope, error?.code ?? "invalid_response");
      return unavailable();
    }
    if (decision.allowed) return null;
    const seconds: number = decision.retry_after_seconds;
    const message = seconds >= 60
      ? `Too many requests. Please try again in about ${Math.ceil(seconds / 60)} minute(s).`
      : `Too many requests. Please try again in ${seconds} second(s).`;
    return NextResponse.json(
      { error: message, retryAfterSeconds: seconds },
      { status: 429, headers: { ...headers, "Retry-After": String(seconds) } }
    );
  } catch {
    console.warn("API rate limiter unavailable", scope);
    return unavailable();
  }
}

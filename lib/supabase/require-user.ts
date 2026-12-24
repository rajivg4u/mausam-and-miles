import { NextResponse } from "next/server";
import { checkApiRateLimit, type ApiRateScope } from "@/lib/api-rate-limit";
import { createClient } from "@/lib/supabase/server";
import type { ServerTiming } from "@/lib/server-timing";

export async function requireApiUser(scope: ApiRateScope, timing?: ServerTiming, onAdmitted?: (userId: string) => void): Promise<NextResponse | null> {
  const headers = { "Cache-Control": "private, no-store" };
  try {
    const verify = async () => {
      const supabase = await createClient();
      return supabase.auth.getUser();
    };
    const { data: { user }, error } = timing ? await timing.measure("auth", verify) : await verify();
    if (!error && user) {
      const consumeQuota = () => checkApiRateLimit(user.id, scope);
      const denied = timing ? await timing.measure("quota", consumeQuota) : await consumeQuota();
      // Only a verified, quota-admitted identity can scope private request caches.
      if (!denied) onAdmitted?.(user.id);
      return denied;
    }
    return NextResponse.json({ error: "Authentication required" }, { status: 401, headers });
  } catch {
    return NextResponse.json({ error: "Authentication unavailable" }, { status: 503, headers });
  }
}

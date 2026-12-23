import { NextResponse } from "next/server";
import { checkApiRateLimit, type ApiRateScope } from "@/lib/api-rate-limit";
import { createClient } from "@/lib/supabase/server";
import type { ServerTiming } from "@/lib/server-timing";

export async function requireApiUser(scope: ApiRateScope, timing?: ServerTiming): Promise<NextResponse | null> {
  const headers = { "Cache-Control": "private, no-store" };
  try {
    const verify = async () => {
      const supabase = await createClient();
      return supabase.auth.getUser();
    };
    const { data: { user }, error } = timing ? await timing.measure("auth", verify) : await verify();
    if (!error && user) {
      const consumeQuota = () => checkApiRateLimit(user.id, scope);
      return timing ? await timing.measure("quota", consumeQuota) : await consumeQuota();
    }
    return NextResponse.json({ error: "Authentication required" }, { status: 401, headers });
  } catch {
    return NextResponse.json({ error: "Authentication unavailable" }, { status: 503, headers });
  }
}

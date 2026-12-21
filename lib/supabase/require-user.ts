import { NextResponse } from "next/server";
import { checkApiRateLimit, type ApiRateScope } from "@/lib/api-rate-limit";
import { createClient } from "@/lib/supabase/server";

export async function requireApiUser(scope: ApiRateScope): Promise<NextResponse | null> {
  const headers = { "Cache-Control": "private, no-store" };
  try {
    const supabase = await createClient();
    const { data: { user }, error } = await supabase.auth.getUser();
    if (!error && user) return await checkApiRateLimit(user.id, scope);
    return NextResponse.json({ error: "Authentication required" }, { status: 401, headers });
  } catch {
    return NextResponse.json({ error: "Authentication unavailable" }, { status: 503, headers });
  }
}

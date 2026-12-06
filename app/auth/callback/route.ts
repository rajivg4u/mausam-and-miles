
import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";

export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url);

  const code = searchParams.get("code");
  const tokenHash = searchParams.get("token_hash");
  const type = searchParams.get("type");

  const redirect = (path: string) => {
    const response = NextResponse.redirect(new URL(path, origin));
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  };

  const supabase = await createClient();

  if (code) {
    const { error } =
      await supabase.auth.exchangeCodeForSession(code);

    if (!error) {
      return redirect("/login?verified=1");
    }
    console.warn("Auth code exchange failed", { code: error.code, status: error.status });
    if (error.code === "pkce_code_verifier_not_found") {
      return redirect("/login?verification=continue_sign_in");
    }
    return redirect("/login?verification=session_failed");
  } else if (
    tokenHash &&
    (type === "signup" ||
      type === "email" ||
      type === "recovery" ||
      type === "invite" ||
      type === "magiclink" ||
      type === "email_change")
  ) {
    const { error } = await supabase.auth.verifyOtp({
      token_hash: tokenHash,
      type,
    });

    if (!error) {
      if (type === "recovery") {
        return redirect("/reset-password");
      }

      return redirect("/login?verified=1");
    }
    console.warn("Auth token verification failed", { code: error.code, status: error.status });
  }

  return redirect("/login?verification=failed");
}

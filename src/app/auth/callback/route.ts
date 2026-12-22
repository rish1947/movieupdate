import { NextResponse } from "next/server";
import { userClient } from "@/lib/supabase/server";

/** Landing point for the sign-up confirmation email. */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  if (code) {
    const { error } = await (await userClient()).auth.exchangeCodeForSession(code);
    if (!error) return NextResponse.redirect(new URL("/", url.origin));
  }
  return NextResponse.redirect(new URL("/login?confirm=failed", url.origin));
}

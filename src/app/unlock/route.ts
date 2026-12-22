import { ACCESS_COOKIE, cookieValue, isValidKey } from "@/lib/access";

/** Opened once per device, as a private link or from the form on /login. */
export async function GET(request: Request) {
  const ok = isValidKey(new URL(request.url).searchParams.get("key"));
  const headers = new Headers({
    location: ok ? "/" : "/login?key=wrong", "cache-control": "no-store", "referrer-policy": "no-referrer",
  });
  if (ok) {
    const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
    headers.append("set-cookie",
      `${ACCESS_COOKIE}=${cookieValue()}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax${secure}`);
  }
  return new Response(null, { status: 303, headers });
}

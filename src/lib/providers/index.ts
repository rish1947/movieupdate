import { feedProvider } from "./feed";
import { adminClient } from "../supabase/admin";
import { keyPool } from "./keys";
import { serpapiProvider } from "./serpapi";
import type { ShowtimeProvider } from "./types";

export function getProvider(env: Record<string, string | undefined> = process.env): ShowtimeProvider {
  if (env.SHOWTIME_PROVIDER === "feed") {
    if (!env.SHOWTIME_FEED_URL) throw new Error("SHOWTIME_FEED_URL is required when SHOWTIME_PROVIDER=feed");
    return feedProvider(env.SHOWTIME_FEED_URL, env.SHOWTIME_FEED_TOKEN);
  }
  return serpapiProvider(keyPool(adminClient(), env));
}

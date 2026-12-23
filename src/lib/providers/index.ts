import { feedProvider } from "./feed";
import { adminClient } from "../supabase/admin";
import { keyPool } from "./keys";
import { mockProvider } from "./mock";
import { serpapiProvider } from "./serpapi";
import type { ShowtimeProvider } from "./types";

export function getProvider(env: Record<string, string | undefined> = process.env): ShowtimeProvider {
  const name = env.SHOWTIME_PROVIDER || "mock";
  if (name === "mock") return mockProvider();
  if (name === "serpapi") return serpapiProvider(keyPool(adminClient(), env));
  if (name === "feed") {
    if (!env.SHOWTIME_FEED_URL) throw new Error("SHOWTIME_FEED_URL is required when SHOWTIME_PROVIDER=feed");
    return feedProvider(env.SHOWTIME_FEED_URL, env.SHOWTIME_FEED_TOKEN);
  }
  throw new Error(`Unknown SHOWTIME_PROVIDER "${name}"`);
}

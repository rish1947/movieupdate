import type { Config } from "@netlify/functions";
import { runPoll } from "../../src/lib/poller";
import { getProvider } from "../../src/lib/providers";
import { adminClient } from "../../src/lib/supabase/admin";

export default async () => {
  const summary = await runPoll(adminClient(), getProvider());
  console.log(JSON.stringify(summary));
};

// The scheduler ticks every 2 minutes so 2-minute repeat notifications fire on time;
// SerpApi is only called when a rule's own check interval (5/15/30/60 min) is due.
export const config: Config = { schedule: "*/2 * * * *" };

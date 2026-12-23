import type { Config } from "@netlify/functions";
import { runPoll } from "../../src/lib/poller";
import { getProvider } from "../../src/lib/providers";
import { adminClient } from "../../src/lib/supabase/admin";

export default async () => {
  const summary = await runPoll(adminClient(), getProvider());
  console.log(JSON.stringify(summary));
};

// The scheduler ticks every 5 minutes; many ticks find nothing due and exit without a request.
export const config: Config = { schedule: "*/5 * * * *" };

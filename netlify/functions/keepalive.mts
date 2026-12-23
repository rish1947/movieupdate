import type { Config } from "@netlify/functions";
import { beat } from "../../src/lib/heartbeat";
import { adminClient } from "../../src/lib/supabase/admin";

export default async () => {
  const summary = await beat(adminClient());
  console.log(JSON.stringify(summary));
};

// 3:00 UTC is 8:30 AM in India.
export const config: Config = { schedule: "0 3 * * *" };

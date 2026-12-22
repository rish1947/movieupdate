import { runPoll } from "../src/lib/poller";
import { getProvider } from "../src/lib/providers";
import { adminClient } from "../src/lib/supabase/admin";

runPoll(adminClient(), getProvider()).then((s) => console.log(s), (e) => {
  console.error(e);
  process.exitCode = 1;
});

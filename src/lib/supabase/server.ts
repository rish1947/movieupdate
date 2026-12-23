import type { User } from "@supabase/supabase-js";
import { adminClient, must } from "./admin";

const OWNER_EMAIL = "owner@moviestatus.local";
let cachedOwner: User | null = null;

/**
 * Public single-workspace mode: no sign-in or access key required.
 * Uses the pinned owner record in auth.users via the server admin client.
 */
export async function requireUser() {
  const supabase = adminClient();
  cachedOwner ??= await findOrCreateOwner(supabase);
  return { supabase, user: cachedOwner };
}

async function findOrCreateOwner(supabase: ReturnType<typeof adminClient>): Promise<User> {
  // Matched by address, never by position, so another user in the project can't become the owner.
  const { data, error } = await supabase.auth.admin.listUsers({ page: 1, perPage: 1000 });
  if (error) throw new Error(`Auth: ${error.message}`);
  let owner = data.users.find((u) => u.email === OWNER_EMAIL);
  if (!owner) {
    const created = await supabase.auth.admin.createUser({ email: OWNER_EMAIL, email_confirm: true });
    if (created.error) throw new Error(`Auth: ${created.error.message}`);
    owner = created.data.user;
    // The owner address is only an identifier; the real one is entered in Settings.
    await must(supabase.from("notification_settings").update({ email: null }).eq("user_id", owner.id));
  }
  await must(supabase.from("notification_settings").upsert({ user_id: owner.id }, { onConflict: "user_id", ignoreDuplicates: true }));
  return owner;
}

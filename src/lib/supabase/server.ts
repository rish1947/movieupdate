import type { User } from "@supabase/supabase-js";
import { adminClient } from "./admin";

const DEFAULT_OWNER_EMAIL = "owner@moviestatus.local";
let cachedOwner: User | null = null;

/**
 * Single-workspace mode (no sign-in required).
 * Returns the server admin client and a single default owner user in auth.users,
 * creating one automatically on first run.
 */
export async function requireUser() {
  const supabase = adminClient();
  if (!cachedOwner) {
    const { data, error } = await supabase.auth.admin.listUsers({ page: 1, perPage: 1 });
    if (error) throw new Error(`Auth: ${error.message}`);
    let owner = data.users[0] ?? null;
    if (!owner) {
      const created = await supabase.auth.admin.createUser({
        email: DEFAULT_OWNER_EMAIL,
        email_confirm: true,
      });
      if (created.error || !created.data.user) {
        throw new Error(`Auth: ${created.error?.message ?? "Could not initialize default user"}`);
      }
      owner = created.data.user;
    }
    await supabase
      .from("notification_settings")
      .upsert({ user_id: owner.id }, { onConflict: "user_id", ignoreDuplicates: true });
    cachedOwner = owner;
  }
  return { supabase, user: cachedOwner };
}

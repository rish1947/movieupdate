import type { Metadata } from "next";
import { PushToggle, SettingsForm, Telegram, TestButton } from "@/components/settings";
import { must } from "@/lib/supabase/admin";
import { requireUser } from "@/lib/supabase/server";
import type { Settings } from "@/lib/notify/send";
import { formatTimestamp } from "@/lib/time";

export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage() {
  const { supabase, user } = await requireUser();
  const [settings, logs] = await Promise.all([
    must<Settings>(supabase.from("notification_settings").select("*").eq("user_id", user.id).single()),
    must<{ id: string; channel: string; status: string; error_message: string | null; created_at: string; payload: { kind: string; movie?: string } }[]>(
      supabase.from("notification_logs").select("id, channel, status, error_message, created_at, payload")
        .order("created_at", { ascending: false }).limit(20)),
  ]);
  return (
    <div className="space-y-6">
      <h1 className="text-xl font-semibold">Notification settings</h1>
      <div className="grid items-start gap-6 md:grid-cols-2">
        <section className="card"><SettingsForm settings={settings} /></section>
        <div className="space-y-6">
          <section className="card">
            <h2 className="mb-2 font-semibold">Push on this device</h2>
            <PushToggle vapidKey={process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY} />
          </section>
          <section className="card">
            <h2 className="mb-2 font-semibold">Telegram</h2>
            <Telegram available={Boolean(process.env.TELEGRAM_BOT_TOKEN)} connected={Boolean(settings.telegram_chat_id)} />
          </section>
        </div>
      </div>
      <section className="card">
        <TestButton />
        <h2 className="mt-6 mb-2 font-semibold">Recent notifications</h2>
        {!logs.length && <p className="text-muted">None sent yet.</p>}
        <ul className="space-y-1 text-sm">
          {logs.map((l) => (
            <li key={l.id}>
              {formatTimestamp(l.created_at)}: {l.payload.movie ?? (l.payload.kind === "test" ? "Test" : "Checks paused")} by {l.channel},{" "}
              {l.status}{l.error_message && <span className="text-accent"> ({l.error_message})</span>}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

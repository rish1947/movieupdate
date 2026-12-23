import type { Metadata } from "next";
import { ApiKeys } from "@/components/api-keys";
import { PushToggle, SettingsForm, Telegram, TestButton } from "@/components/settings";
import { loadKeys, toView } from "@/lib/providers/keys";
import { adminClient, must } from "@/lib/supabase/admin";
import { requireUser } from "@/lib/supabase/server";
import type { Settings } from "@/lib/notify/send";
import { formatDate, formatTimestamp } from "@/lib/time";

export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage() {
  const { supabase, user } = await requireUser();
  const [settings, logs, keys, beats] = await Promise.all([
    must<Settings>(supabase.from("notification_settings").select("*").eq("user_id", user.id).single()),
    must<{ id: string; channel: string; status: string; error_message: string | null; created_at: string; payload: { kind: string; movie?: string } }[]>(
      supabase.from("notification_logs").select("id, channel, status, error_message, created_at, payload")
        .order("created_at", { ascending: false }).limit(20)),
    loadKeys(adminClient()),
    must<{ beat_date: string; created_at: string; active_rules: number; active_keys: number; note: string | null }[]>(
      supabase.from("system_heartbeats").select("*").order("beat_date", { ascending: false }).limit(1)),
  ]);
  const now = new Date();
  const beat = beats.at(0);
  return (
    <div className="space-y-6">
      <h1 className="text-xl font-semibold">Settings</h1>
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
        <h2 className="mb-2 font-semibold">Showtime API keys</h2>
        <p className="mb-4 text-sm text-muted">
          Live showtimes come from Google through SerpApi. Keys are stored on the server and never shown again.
          {process.env.SHOWTIME_PROVIDER !== "serpapi" && " They are not in use yet: set SHOWTIME_PROVIDER=serpapi on the server."}
        </p>
        <ApiKeys keys={keys.map((k) => toView(k, now))} />
      </section>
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
      <section className="card text-sm">
        <h2 className="mb-2 text-base font-semibold">Daily database heartbeat</h2>
        {beat
          ? <p>{formatDate(beat.beat_date)}, at {formatTimestamp(beat.created_at)}: {beat.active_rules} active alerts, {beat.active_keys} active keys.{beat.note && ` ${beat.note}.`}</p>
          : <p className="text-muted">None yet. It runs every day at 8:30 AM.</p>}
      </section>
    </div>
  );
}

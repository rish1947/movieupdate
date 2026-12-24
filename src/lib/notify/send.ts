import type { SupabaseClient } from "@supabase/supabase-js";
import { Resend } from "resend";
import { sendNotification } from "web-push";
import { must } from "../supabase/admin";
import type { Channel } from "../types";
import { render, type AlertPayload } from "./message";

export type Settings = {
  user_id: string;
  email: string | null;
  email_enabled: boolean;
  push_enabled: boolean;
  telegram_enabled: boolean;
  telegram_chat_id: string | null;
};

/** Channels that are switched on and could actually deliver to this user. */
export function usableChannels(s: Settings | undefined, hasPush: boolean, env = process.env): Channel[] {
  if (!s) return [];
  const out: Channel[] = [];
  if (s.push_enabled && hasPush && env.NEXT_PUBLIC_VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY) out.push("push");
  if (s.telegram_enabled && s.telegram_chat_id && env.TELEGRAM_BOT_TOKEN) out.push("telegram");
  if (s.email_enabled && s.email && env.RESEND_API_KEY) out.push("email");
  return out;
}

export async function telegram<T>(method: string, body: object): Promise<T> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) throw new Error("TELEGRAM_BOT_TOKEN is not set");
  let res: Response;
  try {
    res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify(body), signal: AbortSignal.timeout(6_000),
    });
  } catch {
    throw new Error("Could not reach Telegram"); // the original error can contain the token URL
  }
  const json = await res.json().catch(() => ({}));
  if (!json.ok) throw new Error(`Telegram: ${json.description ?? res.status}`);
  return json.result as T;
}

async function sendPush(db: SupabaseClient, userId: string, payload: AlertPayload) {
  const subs = await must<{ id: string; endpoint: string; p256dh: string; auth: string }[]>(
    db.from("push_subscriptions").select("id, endpoint, p256dh, auth").eq("user_id", userId),
  );
  if (!subs.length) throw new Error("No devices are subscribed to push");
  const vapidDetails = {
    subject: process.env.VAPID_SUBJECT || process.env.URL || "https://example.com",
    publicKey: process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY!,
    privateKey: process.env.VAPID_PRIVATE_KEY!,
  };
  const m = render(payload);
  const message = JSON.stringify({ title: m.headline, body: m.pushBody, url: m.url ?? "/tracker" });
  const results = await Promise.allSettled(subs.map((s) =>
    sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, message, {
      vapidDetails, TTL: 3600, urgency: "high", timeout: 6_000,
    }),
  ));
  const failures = results.flatMap((r, i) => (r.status === "rejected" ? [{ sub: subs[i], error: r.reason }] : []));
  const gone = failures.filter((f) => [404, 410].includes(f.error?.statusCode)).map((f) => f.sub.id);
  if (gone.length) await must(db.from("push_subscriptions").delete().in("id", gone));
  if (failures.length === subs.length) {
    throw new Error(`Push: ${failures[0].error?.statusCode ?? failures[0].error?.message ?? "failed"}`);
  }
}

async function sendEmail(to: string, payload: AlertPayload, idempotencyKey: string) {
  const m = render(payload);
  const request = new Resend(process.env.RESEND_API_KEY).emails.send(
    {
      from: process.env.RESEND_FROM_EMAIL || "onboarding@resend.dev",
      to, subject: m.subject, html: m.html, text: m.url ? `${m.text}\n\nBook: ${m.url}` : m.text,
    },
    { idempotencyKey },
  );
  const timeout = new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Email: timed out")), 8_000).unref());
  const { error } = await Promise.race([request, timeout]);
  if (error) throw new Error(`Email: ${error.message}`);
}

export async function deliver(
  db: SupabaseClient, channel: Channel, settings: Settings, payload: AlertPayload, id: string,
) {
  if (channel === "push") return sendPush(db, settings.user_id, payload);
  if (channel === "email") {
    if (!settings.email) throw new Error("No email address is set");
    return sendEmail(settings.email, payload, id);
  }
  if (!settings.telegram_chat_id) throw new Error("Telegram is not connected");
  const m = render(payload);
  await telegram("sendMessage", {
    chat_id: settings.telegram_chat_id, text: m.text.slice(0, 4000), link_preview_options: { is_disabled: true },
    ...(m.url ? { reply_markup: { inline_keyboard: [[{ text: "🎟️ Book now", url: m.url }]] } } : {}),
  });
}

const MAX_ATTEMPTS = 4;

/** Send everything queued. Failures stay queued and are retried on later runs. */
export async function drainOutbox(db: SupabaseClient, deadline: number) {
  const counts = { sent: 0, failed: 0 };
  const logs = await must<{
    id: string; user_id: string; channel: Channel; payload: AlertPayload; attempts: number;
  }[]>(
    db.from("notification_logs").select("id, user_id, channel, payload, attempts")
      .eq("status", "pending").lte("send_after", new Date().toISOString())
      .order("send_after").order("id").limit(100),
  );
  if (!logs.length) return counts;
  const settings = await must<Settings[]>(
    db.from("notification_settings").select("*").in("user_id", [...new Set(logs.map((l) => l.user_id))]),
  );
  const queue = [...logs];
  await Promise.all(Array.from({ length: 5 }, async () => {
    for (let log = queue.shift(); log && Date.now() < deadline; log = queue.shift()) {
      const attempts = log.attempts + 1;
      let update: object;
      try {
        const s = settings.find((x) => x.user_id === log!.user_id);
        if (!s) throw new Error("No notification settings");
        await deliver(db, log.channel, s, log.payload, log.id);
        counts.sent++;
        update = { status: "sent", attempts, sent_at: new Date().toISOString(), error_message: null };
      } catch (e) {
        counts.failed++;
        const message = e instanceof Error ? e.message : String(e);
        update = { status: attempts >= MAX_ATTEMPTS ? "failed" : "pending", attempts, error_message: message.slice(0, 500) };
      }
      await must(db.from("notification_logs").update(update).eq("id", log.id));
    }
  }));
  return counts;
}

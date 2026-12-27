import { NextResponse } from "next/server";
import { z } from "zod";
import { deliver, usableChannels, type Settings } from "@/lib/notify/send";
import { adminClient, must } from "@/lib/supabase/admin";
import { requireUser } from "@/lib/supabase/server";
import { STATUSES } from "@/lib/types";

const payloadSchema = z.object({
  kind: z.enum(["open", "new_show", "status_change", "test"]),
  movie: z.string().min(1).max(150),
  city: z.string().max(100).optional(),
  date: z.iso.date().optional(),
  note: z.string().max(400).optional(),
  channels: z.object({
    email: z.boolean().optional(),
    push: z.boolean().optional(),
    telegram: z.boolean().optional(),
  }),
  theaters: z.array(z.object({
    name: z.string().min(1).max(160),
    url: z.url({ protocol: /^https?$/ }).nullish(),
    shows: z.array(z.object({
      time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
      format: z.string().max(80),
      status: z.enum(STATUSES),
    })).max(50),
  })).max(20).optional(),
});

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "POST, OPTIONS",
  "access-control-allow-headers": "content-type, x-extension-secret",
};

export function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS });
}

export async function POST(request: Request) {
  const secret = process.env.EXTENSION_WEBHOOK_SECRET?.trim();
  if (secret && request.headers.get("x-extension-secret") !== secret) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: CORS });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400, headers: CORS });
  }

  const parsed = payloadSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid payload" }, { status: 400, headers: CORS });
  }

  const data = parsed.data;
  const { user } = await requireUser();
  const db = adminClient();

  const [settings, subs] = await Promise.all([
    must<Settings>(db.from("notification_settings").select("*").eq("user_id", user.id).single()),
    must<unknown[]>(db.from("push_subscriptions").select("id").eq("user_id", user.id).limit(1)),
  ]);

  const wanted = usableChannels(settings, subs.length > 0).filter((c) => Boolean(data.channels[c]));
  if (!wanted.length) {
    return NextResponse.json({ ok: true, sent: [] }, { headers: CORS });
  }

  const alertPayload = {
    kind: data.kind,
    demo: false,
    movie: data.movie,
    city: data.city,
    date: data.date,
    detectedAt: data.kind === "open" ? new Date().toISOString() : undefined,
    note: data.note,
    theaters: (data.theaters ?? []).map((t) => ({
      name: t.name,
      url: t.url ?? null,
      shows: t.shows,
    })),
  };

  const results = await Promise.all(
    wanted.map(async (channel) => {
      const id = crypto.randomUUID();
      const error = await deliver(db, channel, settings, alertPayload, id).then(() => null, (e: Error) => e.message);
      await must(db.from("notification_logs").insert({
        id,
        user_id: user.id,
        channel,
        payload: alertPayload,
        attempts: 1,
        status: error ? "failed" : "sent",
        error_message: error,
        sent_at: error ? null : new Date().toISOString(),
      }));
      return { channel, ok: !error, error };
    }),
  );

  return NextResponse.json({ ok: true, results }, { headers: CORS });
}

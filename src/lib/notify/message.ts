import { formatDate, formatTime, formatTimestamp } from "../time";
import { STATUS_LABEL, type Status } from "../types";

export type AlertPayload = {
  kind: "open" | "new_show" | "status_change" | "paused" | "test";
  demo: boolean;
  movie?: string;
  city?: string;
  date?: string;
  theaters?: { name: string; url: string | null; shows: { time: string; format: string; status: Status }[] }[];
  /** When the opening was seen; absent if it was already open when tracking began. */
  detectedAt?: string;
  note?: string;
};

const HEADLINE: Record<AlertPayload["kind"], string> = {
  open: "🎟️ Booking opened!",
  new_show: "🆕 New showtimes added",
  status_change: "🔄 Seat availability changed",
  paused: "⏸️ Checks paused",
  test: "✅ Test alert",
};
const MAX_THEATERS = 6;
const MAX_SHOWS = 8;

export function safeUrl(url: string | null | undefined) {
  return url && /^https?:\/\//i.test(url) && URL.canParse(url) ? url : null;
}

const LISTED_NOTE = "From Google's listings. Book on BookMyShow, District or the theater's own site.";

/** Google's links open its listing, not a booking page. */
export const linkLabel = (url: string) =>
  /(^|\.)google\.[a-z.]+$/.test(new URL(url).hostname) ? "See on Google" : "Book now";

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function render(p: AlertPayload) {
  const theaters = p.theaters ?? [];
  // Google says a show is on, not whether tickets are left.
  const listedOnly = theaters.length > 0 && theaters.every((t) => t.shows.every((s) => s.status === "listed"));
  const blocks = theaters.slice(0, MAX_THEATERS).map((t) => {
    const more = t.shows.length - MAX_SHOWS;
    const shows = t.shows.slice(0, MAX_SHOWS)
      .map((s) => `${formatTime(s.time)}${s.format ? ` ${s.format}` : ""}${s.status === "listed" ? "" : ` (${STATUS_LABEL[s.status]})`}`)
      .join(" | ");
    return { name: t.name, url: safeUrl(t.url), shows: more > 0 ? `${shows} | +${more} more` : shows };
  });
  const headline = (p.demo ? "[DEMO] " : "") + (
    p.kind !== "open" ? HEADLINE[p.kind] : listedOnly ? "🎟️ Showtimes are up!" : p.detectedAt ? HEADLINE.open : "🎟️ Booking is open"
  );
  const facts: [string, string][] = [];
  if (p.movie) facts.push(["Movie", p.movie]);
  if (p.city) facts.push(["City", p.city]);
  if (p.date) facts.push(["Date", formatDate(p.date)]);
  if (p.detectedAt) facts.push(["Detected", formatTimestamp(p.detectedAt)]);
  const extra = theaters.length > MAX_THEATERS ? `…and ${theaters.length - MAX_THEATERS} more theaters` : "";
  const url = blocks.find((b) => b.url)?.url ?? null;

  const text = [
    headline, ...facts.map(([k, v]) => `${k}: ${v}`),
    ...blocks.map((b) => `\n${b.name}\n${b.shows}`), extra, listedOnly ? LISTED_NOTE : "", p.note ?? "",
  ].filter(Boolean).join("\n");

  const html = `<div style="font-family:system-ui,sans-serif;max-width:560px;margin:auto;color:#1d1a16">
<h2 style="margin:0 0 12px">${escapeHtml(headline)}</h2>
${facts.map(([k, v]) => `<div><b>${k}:</b> ${escapeHtml(v)}</div>`).join("\n")}
${blocks.map((b) => `<div style="margin-top:16px;padding:12px;border:1px solid #ddd;border-radius:8px">
<b>${escapeHtml(b.name)}</b><div style="margin:6px 0">${escapeHtml(b.shows)}</div>
${b.url ? `<a href="${escapeHtml(b.url)}" style="display:inline-block;padding:8px 14px;background:#b3261e;color:#fff;border-radius:6px;text-decoration:none">${linkLabel(b.url)}</a>` : ""}</div>`).join("\n")}
${extra ? `<p>${extra}</p>` : ""}${listedOnly ? `<p>${LISTED_NOTE}</p>` : ""}${p.note ? `<p>${escapeHtml(p.note)}</p>` : ""}</div>`;

  const subject = [headline, p.movie, p.date && formatDate(p.date)].filter(Boolean).join(" · ");
  const pushBody = [
    [p.movie, p.date && formatDate(p.date)].filter(Boolean).join(" · "),
    ...blocks.slice(0, 2).map((b) => `${b.name}: ${b.shows}`), p.note ?? "",
  ].filter(Boolean).join("\n").slice(0, 600);

  return { headline, text, html, subject, url, pushBody };
}

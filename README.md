# Movie Booking Alerts

Get an alert by push, Telegram or email when advance booking opens for your movie, date and theater. It also tracks added showtimes, seat availability and when each theater opened. It never books anything.

Next.js on Netlify, Supabase Postgres, and a Netlify Scheduled Function that ticks every 5 minutes.

## Showtime source

`SHOWTIME_PROVIDER` picks one:

- `mock` (default): simulated data, marked as a demo in the UI and in every alert.
- `serpapi`: Google's showtimes through [SerpApi](https://serpapi.com). Add keys in Settings, or set `SERPAPI_API_KEYS` (comma-separated), which is used only while Settings has none.
- `feed`: a licensed showtime API behind the contract below.

### SerpApi

- Google lists showtimes, not bookings. Alerts mean showtimes have appeared for your date. There is no seat status, and links open Google, not a booking page.
- Google's coverage of small towns isn't guaranteed. The Tracker says when Google showed nothing at all for a movie.
- One search covers every date Google lists for a movie in a place. Searching every 15 minutes uses about 86 a day, so a free key's 250 last about 3 days. SerpApi's cache is skipped, because it lasts an hour.
- With "any active key", the key with most searches left is used, and a spent or rejected key is skipped. An alert set to one key never uses another. The hourly limit pauses all checks instead.
- "Theaters near me" saves your location rounded to about 1 km.

### Licensed feed

There is no BookMyShow or District scraper. BookMyShow blocks automated requests, and District's terms forbid scraping. To use a licensed showtime API, put it behind the contract below, and set `SHOWTIME_PROVIDER=feed`, `SHOWTIME_FEED_URL` and optionally `SHOWTIME_FEED_TOKEN` (sent as a Bearer token). You can instead implement `ShowtimeProvider` in `src/lib/providers`.

| Request | JSON response |
| --- | --- |
| `GET /cities` | `[{id, name}]` |
| `GET /cities/{id}/movies` | `[{id, title, status: "now_showing" \| "upcoming", posterUrl?}]` |
| `GET /cities/{id}/theaters` | `[{id, name, area?}]` |
| `GET /showtimes?city=&movie=&date=YYYY-MM-DD` | `[{id, theater: {id, name, area?}, time: "HH:MM", format, language?, status, bookingUrl?}]` |

`status` is `available`, `filling_fast`, `almost_full` or `sold_out`. A show's `id` must stay the same for its lifetime. Return `[]` only when booking isn't open, and an error status for failures. A 403, 429 or non-JSON reply pauses all checks for 30 minutes, doubling up to 6 hours.

## Setup

1. In the Supabase SQL Editor, run each file in `supabase/migrations` once, in order.
2. Copy `.env.example` to `.env.local` and fill it in. Generate push keys with `npx web-push generate-vapid-keys`.
3. `npm install`, then `npm run dev`. Scheduled checks don't run locally; use `npm run poll` for one check.

### Deploy

1. Connect the repository in Netlify and add the variables from `.env.example`. `NEXT_PUBLIC_*` values are built in, so redeploy after changing them.
2. The site has no sign-in: anyone with its address can see and change alerts, settings and API keys (only masked previews of keys are shown).

Resend's `onboarding@resend.dev` sender only delivers to your own Resend account address. Verify a domain to email anyone else.

## How checks work

Rules are grouped so each movie and date is fetched once per check, however many rules want it.

Each alert is checked every 5, 15, 30 or 60 minutes, as chosen. Checks slow to hourly once everything the alert waits for has opened, and to every 30 minutes from 1:30 to 6:30 AM India time unless midnight drop is on.

A second function runs daily at 8:30 AM India time. It writes a row to `system_heartbeats`, so the database is never idle, and refreshes each key's usage from SerpApi. Settings shows the latest one.

Alerts are queued in the database with unique keys, so none is queued twice. Failed deliveries are tried up to 4 times. All dates and times are India time.

## Commands

`npm test`, `npm run typecheck`, `npm run lint`, `npm run build`

# Movie Booking Alerts

Get an alert by push, Telegram or email when advance booking opens for your movie, date and theater. It also tracks added showtimes, seat availability and when each theater opened. It never books anything.

Next.js on Netlify, Supabase Postgres, and a Netlify Scheduled Function that ticks every 2 minutes.

## Showtime source

**The app ships with simulated data** (`SHOWTIME_PROVIDER=mock`), marked as a demo in the UI and in every alert.

It has no BookMyShow or District scraper. BookMyShow blocks automated requests, and District's terms forbid scraping. For real alerts, get access to a licensed showtime API, put it behind the contract below, and set `SHOWTIME_PROVIDER=feed`, `SHOWTIME_FEED_URL` and optionally `SHOWTIME_FEED_TOKEN` (sent as a Bearer token). You can instead implement `ShowtimeProvider` in `src/lib/providers`.

| Request | JSON response |
| --- | --- |
| `GET /cities` | `[{id, name}]` |
| `GET /cities/{id}/movies` | `[{id, title, status: "now_showing" \| "upcoming", posterUrl?}]` |
| `GET /cities/{id}/theaters` | `[{id, name, area?}]` |
| `GET /showtimes?city=&movie=&date=YYYY-MM-DD` | `[{id, theater: {id, name, area?}, time: "HH:MM", format, language?, status, bookingUrl?}]` |

`status` is `available`, `filling_fast`, `almost_full` or `sold_out`. A show's `id` must stay the same for its lifetime. Return `[]` only when booking isn't open, and an error status for failures. A 403, 429 or non-JSON reply pauses all checks for 30 minutes, doubling up to 6 hours.

## Setup

1. In the Supabase SQL Editor, run `supabase/migrations/001_initial_schema.sql` once.
2. Copy `.env.example` to `.env.local` and fill it in. Generate push keys with `npx web-push generate-vapid-keys`.
3. `npm install`, then `npm run dev`. Scheduled checks don't run locally; use `npm run poll` for one check.

### Deploy

1. Connect the repository in Netlify and add the variables from `.env.example`. `NEXT_PUBLIC_*` values are built in, so redeploy after changing them.
2. Open `https://YOUR-SITE/unlock?key=YOUR_ACCESS_KEY` once on each device. A cookie remembers it for a year. In an app installed on an iPhone's Home Screen, you may need to enter the key once more.

Anyone with that link controls the site, so keep it private. To lock out every device, change `ACCESS_KEY` and redeploy. Without a valid `ACCESS_KEY` the site stays locked.

Resend's `onboarding@resend.dev` sender only delivers to your own Resend account address. Verify a domain to email anyone else.

## How checks work

Rules are grouped so each movie and date is fetched once per check, however many rules want it.

| Situation | Interval |
| --- | --- |
| Someone is still waiting, and the date is within 3 days | 2 minutes |
| Otherwise | 10 minutes |
| 1:30 to 6:30 AM India time, unless midnight drop is on | 30 minutes |

Alerts are queued in the database with unique keys, so none is queued twice. Failed deliveries are tried up to 4 times. All dates and times are India time.

## Commands

`npm test`, `npm run typecheck`, `npm run lint`, `npm run build`

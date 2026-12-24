export const STATUSES = ["listed", "available", "filling_fast", "almost_full", "sold_out"] as const;
export type Status = (typeof STATUSES)[number];
export const STATUS_LABEL: Record<Status, string> = {
  listed: "Listed",
  available: "Available",
  filling_fast: "Filling Fast",
  almost_full: "Almost Full",
  sold_out: "Sold Out",
};

export const TIME_SLOTS = ["morning", "matinee", "evening", "night"] as const;
export type TimeSlot = (typeof TIME_SLOTS)[number];
export const FORMATS = ["2D", "3D", "IMAX", "4DX"] as const;
export type Format = (typeof FORMATS)[number];
export const CHANNELS = ["push", "telegram", "email"] as const;
export type Channel = (typeof CHANNELS)[number];
export const INTERVALS = [5, 15, 30, 60] as const;
export const RADII = [5, 10, 15, 25] as const;

export type City = { id: string; provider: string; external_id: string; name: string; slug: string; lat?: number | null };
export type Movie = { id: string; city_id: string; external_id: string; title: string; status: string };
export type Theater = { id: string; city_id: string; external_id: string; name: string; area: string | null; distance_km?: number | null };

export type WatchRule = {
  id: string;
  user_id: string;
  city_id: string;
  mode: "specific_theaters" | "city_wide" | "nearest_theaters";
  movie_ids: string[];
  theater_ids: string[];
  /** Parts of theater names; matched against theaters as they are found. */
  theater_queries: string[];
  radius_km: number;
  poll_interval_minutes: number;
  repeat_count?: number;
  repeat_interval_minutes?: number;
  /** Null means any active key. */
  api_key_id: string | null;
  target_dates: string[];
  preferred_time_slots: TimeSlot[];
  preferred_formats: Format[];
  notify_on_open: boolean;
  notify_on_new_show: boolean;
  notify_on_status_change: boolean;
  midnight_drop_mode: boolean;
  channels: Partial<Record<Channel, boolean>>;
  is_active: boolean;
  expires_at: string | null;
  created_at: string;
};

export type Snapshot = {
  id: string;
  movie_id: string;
  theater_id: string;
  external_id: string;
  show_date: string;
  /** HH:MM or HH:MM:SS, theater-local */
  show_time: string;
  format: string;
  language: string | null;
  availability_status: Status;
  booking_url: string | null;
  is_listed: boolean;
};

export type EventType = "booking_opened" | "new_show" | "status_change";
export type BookingEvent = {
  id: string;
  movie_id: string;
  theater_id: string;
  showtime_id: string | null;
  event_type: EventType;
  show_date: string;
  show_time: string | null;
  previous_status: Status | null;
  new_status: Status | null;
  is_baseline: boolean;
  detected_at: string;
};

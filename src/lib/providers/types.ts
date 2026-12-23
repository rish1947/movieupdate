import type { Status } from "../types";

export type ProviderCity = { id: string; name: string };
export type ProviderMovie = {
  id: string; title: string; status: "now_showing" | "upcoming"; posterUrl?: string | null;
};
export type ProviderTheater = { id: string; name: string; area?: string | null; distanceKm?: number | null };
export type ProviderShow = {
  /** Stable for the life of the showtime; a changed id is seen as a new show. */
  id: string;
  theater: ProviderTheater;
  /** HH:MM, theater-local */
  time: string;
  format: string;
  language?: string | null;
  status: Status;
  bookingUrl?: string | null;
};

/** A source of showtimes. Implementations must be sources we are permitted to query. */
export interface ShowtimeProvider {
  readonly name: string;
  readonly isDemo: boolean;
  /** Has no catalog: movies are typed in, theaters matched by name or distance, and seats unknown. */
  readonly freeform?: boolean;
  listCities(): Promise<ProviderCity[]>;
  listMovies(cityId: string): Promise<ProviderMovie[]>;
  listTheaters(cityId: string): Promise<ProviderTheater[]>;
  /** Empty means bookings are not open. Failures must throw, never return empty. */
  getShowtimes(q: ShowtimeQuery): Promise<ProviderShow[]>;
}

export type ShowtimeQuery = {
  cityId: string; movieId: string; title: string; date: string;
  /** Use only these API keys; null or absent means any. */
  keyIds?: string[] | null;
  /** Told why nothing was found, when the source knows. */
  onNote?: (note: string) => void;
};

/** No API key this request may use has searches left. Other requests may still go ahead. */
export class QuotaError extends Error {
  constructor(readonly keyIds: string[] | null) {
    super(keyIds ? "The API key chosen for this alert has no searches left" : "No API key has searches left");
    this.name = "QuotaError";
  }
}

/** The source refused us (403, 429 or a bot challenge). Stop at once; never work around it. */
export class ProviderBlockedError extends Error {
  constructor(message: string, readonly retryAfterSeconds?: number) {
    super(message);
    this.name = "ProviderBlockedError";
  }
}

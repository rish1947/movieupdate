import { addDays, daysBetween, localDate, showStart } from "../time";
import type { Status } from "../types";
import type { ProviderShow, ShowtimeProvider } from "./types";

const CITIES = [["kochi", "Kochi"], ["bengaluru", "Bengaluru"], ["chennai", "Chennai"], ["mumbai", "Mumbai"]];
const MOVIES = [
  ["doomsday", "Doomsday (Demo)", "now_showing"],
  ["midnight-express", "Midnight Express (Demo)", "now_showing"],
  ["monsoon-letters", "Monsoon Letters (Demo)", "upcoming"],
] as const;
const THEATERS = [
  ["grand", "Grand Talkies", "Central"], ["regal", "Regal Cinemas", "North"],
  ["star", "Star Multiplex", "East"], ["lotus", "Lotus Screens", "South"], ["galaxy", "Galaxy IMAX", "West"],
];

function hash(text: string) {
  let h = 2166136261;
  for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}

/**
 * Simulated data, computed only from the clock. Dates up to tomorrow are open; each theater
 * opens the day after tomorrow at its own time today; later dates are closed. A late show is
 * added three hours after opening, and seats fill up over time.
 */
export function mockProvider(clock: () => Date = () => new Date()): ShowtimeProvider {
  return {
    name: "mock",
    isDemo: true,
    listCities: async () => CITIES.map(([id, name]) => ({ id, name })),
    listMovies: async () => MOVIES.map(([id, title, status]) => ({ id, title, status })),
    listTheaters: async (cityId) => THEATERS.map(([id, name, area]) => ({ id: `${cityId}-${id}`, name, area })),
    async getShowtimes({ cityId, movieId, date }) {
      const now = clock();
      if (daysBetween(localDate(now), date) > 2 || date < localDate(now)) return [];
      return THEATERS.flatMap(([id, name, area]): ProviderShow[] => {
        const seed = hash(`${cityId}|${movieId}|${date}|${id}`);
        const opensAt = showStart(addDays(date, -2), "00:00").getTime() + (seed % 1440) * 60_000;
        const hoursOpen = (now.getTime() - opensAt) / 3_600_000;
        if (hoursOpen < 0) return [];
        const times = ["10:30", "14:15", "18:45", ...(hoursOpen >= 3 ? ["22:00"] : [])];
        return times.map((time) => {
          const fill = hoursOpen * (0.5 + (hash(`${seed}${time}`) % 100) / 50);
          const status: Status =
            fill > 60 ? "sold_out" : fill > 40 ? "almost_full" : fill > 18 ? "filling_fast" : "available";
          return {
            id: `${id}-${time}`,
            theater: { id: `${cityId}-${id}`, name, area },
            time,
            format: id === "galaxy" ? "IMAX 3D" : time === "14:15" ? "2D" : "3D",
            language: "English",
            status,
            bookingUrl: `https://example.com/demo/${movieId}/${date}/${id}`,
          };
        });
      });
    },
  };
}

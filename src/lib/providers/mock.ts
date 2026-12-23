import { addDays, daysBetween, localDate, showStart } from "../time";
import type { Status } from "../types";
import type { ProviderShow, ShowtimeProvider } from "./types";

const CITIES: readonly [string, string][] = [
  // Kerala — all 14 districts & cinema towns
  ["kannur", "Kannur — Kannur"],
  ["payyannur", "Kannur — Payyannur"],
  ["thalassery", "Kannur — Thalassery"],
  ["taliparamba", "Kannur — Taliparamba"],
  ["mattannur", "Kannur — Mattannur"],
  ["iritty", "Kannur — Iritty"],
  ["kuthuparamba", "Kannur — Kuthuparamba"],

  ["kasaragod", "Kasaragod — Kasaragod"],
  ["kanhangad", "Kasaragod — Kanhangad"],
  ["nileshwaram", "Kasaragod — Nileshwaram"],

  ["kozhikode", "Kozhikode — Kozhikode"],
  ["vadakara", "Kozhikode — Vadakara"],
  ["koyilandy", "Kozhikode — Koyilandy"],
  ["mukkam", "Kozhikode — Mukkam"],

  ["kalpetta", "Wayanad — Kalpetta"],
  ["sulthan-bathery", "Wayanad — Sulthan Bathery"],
  ["mananthavady", "Wayanad — Mananthavady"],

  ["malappuram", "Malappuram — Malappuram"],
  ["manjeri", "Malappuram — Manjeri"],
  ["perinthalmanna", "Malappuram — Perinthalmanna"],
  ["tirur", "Malappuram — Tirur"],
  ["kottakkal", "Malappuram — Kottakkal"],
  ["ponnani", "Malappuram — Ponnani"],
  ["nilambur", "Malappuram — Nilambur"],

  ["palakkad", "Palakkad — Palakkad"],
  ["ottapalam", "Palakkad — Ottapalam"],
  ["pattambi", "Palakkad — Pattambi"],
  ["shoranur", "Palakkad — Shoranur"],
  ["mannarkkad", "Palakkad — Mannarkkad"],

  ["thrissur", "Thrissur — Thrissur"],
  ["chalakudy", "Thrissur — Chalakudy"],
  ["irinjalakuda", "Thrissur — Irinjalakuda"],
  ["kodungallur", "Thrissur — Kodungallur"],
  ["kunnamkulam", "Thrissur — Kunnamkulam"],
  ["guruvayur", "Thrissur — Guruvayur"],

  ["kochi", "Ernakulam — Kochi"],
  ["aluva", "Ernakulam — Aluva"],
  ["angamaly", "Ernakulam — Angamaly"],
  ["perumbavoor", "Ernakulam — Perumbavoor"],
  ["muvattupuzha", "Ernakulam — Muvattupuzha"],
  ["north-paravur", "Ernakulam — North Paravur"],
  ["kothamangalam", "Ernakulam — Kothamangalam"],

  ["thodupuzha", "Idukki — Thodupuzha"],
  ["kattappana", "Idukki — Kattappana"],
  ["adimali", "Idukki — Adimali"],

  ["kottayam", "Kottayam — Kottayam"],
  ["pala", "Kottayam — Pala"],
  ["changanassery", "Kottayam — Changanassery"],
  ["vaikom", "Kottayam — Vaikom"],
  ["kanjirappally", "Kottayam — Kanjirappally"],

  ["alappuzha", "Alappuzha — Alappuzha"],
  ["chengannur", "Alappuzha — Chengannur"],
  ["kayamkulam", "Alappuzha — Kayamkulam"],
  ["cherthala", "Alappuzha — Cherthala"],
  ["mavelikkara", "Alappuzha — Mavelikkara"],

  ["pathanamthitta", "Pathanamthitta — Pathanamthitta"],
  ["thiruvalla", "Pathanamthitta — Thiruvalla"],
  ["adoor", "Pathanamthitta — Adoor"],

  ["kollam", "Kollam — Kollam"],
  ["karunagappally", "Kollam — Karunagappally"],
  ["kottarakkara", "Kollam — Kottarakkara"],
  ["punalur", "Kollam — Punalur"],
  ["anchal", "Kollam — Anchal"],

  ["thiruvananthapuram", "Thiruvananthapuram — Thiruvananthapuram"],
  ["attingal", "Thiruvananthapuram — Attingal"],
  ["nedumangad", "Thiruvananthapuram — Nedumangad"],
  ["neyyattinkara", "Thiruvananthapuram — Neyyattinkara"],
  ["varkala", "Thiruvananthapuram — Varkala"],

  // Major nearby & Indian cities
  ["bengaluru", "Bengaluru"],
  ["chennai", "Chennai"],
  ["coimbatore", "Coimbatore"],
  ["mangaluru", "Mangaluru"],
  ["mysuru", "Mysuru"],
  ["mumbai", "Mumbai"],
  ["hyderabad", "Hyderabad"],
  ["delhi-ncr", "Delhi NCR"],
];

const MOVIES = [
  ["doomsday", "Doomsday (Demo)", "now_showing"],
  ["midnight-express", "Midnight Express (Demo)", "now_showing"],
  ["monsoon-letters", "Monsoon Letters (Demo)", "upcoming"],
] as const;

type TheaterDef = readonly [string, string, string];

const CITY_THEATERS: Record<string, readonly TheaterDef[]> = {
  kannur: [
    ["savitha", "Savitha Film City", "Kannur Town"],
    ["cinepolis-secura", "Cinepolis Secura Centre", "Thana"],
    ["sagar", "Sagar Cinemas", "Fort Road"],
    ["kavitha", "Kavitha Theatre", "Kannur"],
    ["samudra", "Samudra Cinemas", "Kannur"],
  ],
  payyannur: [
    ["archana", "Archana Cineplex", "Payyannur"],
    ["shanthi", "Shanthi Cinemas", "Perumba"],
    ["sumangali", "Sumangali Mini Cineplex", "Payyannur"],
    ["aradhana", "Aradhana Theatre", "Payyannur"],
    ["rajadhani", "Rajadhani Cinemas", "Payyannur"],
  ],
  thalassery: [
    ["liberty-paradise", "Liberty Paradise", "Thalassery"],
    ["liberty-suite", "Liberty Movie House", "Thalassery"],
    ["chithravani", "Chithravani Cinemas", "Thalassery"],
  ],
  taliparamba: [
    ["alinkal", "Alinkal Cineplex", "Taliparamba"],
    ["crown-tba", "Classic Cinemas", "Taliparamba"],
    ["harihar", "Harihar Talkies", "Taliparamba"],
  ],
  mattannur: [
    ["sahina", "Sahina Cineplex", "Mattannur"],
    ["kairali-mtn", "Kairali Theatre", "Mattannur"],
  ],
  iritty: [
    ["new-india", "New India Paradise", "Iritty"],
    ["kalpana-iritty", "Kalpana Cinemas", "Iritty"],
  ],
  kuthuparamba: [
    ["baby-cinemas", "Baby Cinemas", "Kuthuparamba"],
    ["sree-krishna", "Sree Krishna Talkies", "Kuthuparamba"],
  ],
  kasaragod: [
    ["kaveri", "Kaveri Cinemas", "Kasaragod"],
    ["mehboob", "Mehboob Theatre", "Kasaragod"],
    ["moviemax-ksd", "MovieMax", "Kasaragod"],
  ],
  kanhangad: [
    ["deepthi", "Deepthi Cinemas", "Kanhangad"],
    ["vinayaka", "Vinayaka Paradise", "Kanhangad"],
    ["vgm", "VGM Multiplex", "Kanhangad"],
  ],
  kozhikode: [
    ["crown-clt", "Crown Theatre", "SM Street"],
    ["cinepolis-gokulam", "Cinepolis Gokulam Mall", "Arayidathupalam"],
    ["palaxi", "Palaxi Cinemas HiLITE Mall", "Palazhi"],
    ["apsara", "Apsara Theatre", "Link Road"],
    ["kairali-sree", "Kairali Sree", "Mavoor Road"],
  ],
  kochi: [
    ["pvr-lulu", "PVR Lulu Mall", "Edappally"],
    ["cinepolis-centre", "Cinepolis Centre Square", "MG Road"],
    ["vanitha-vineetha", "Vanitha Vineetha", "Edappally"],
    ["shenoys", "Shenoys", "MG Road"],
    ["pvr-forum", "PVR Forum Mall", "Maradu"],
  ],
  thrissur: [
    ["ragam", "Ragam Theatre", "Swaraj Round"],
    ["inox-sobha", "INOX Sobha City Mall", "Puzhakkal"],
    ["ganam", "Ganam Cinemas", "Thrissur"],
    ["jos", "Jos Theatre", "Thrissur"],
  ],
  thiruvananthapuram: [
    ["aries-plex", "Aries Plex SL Cinemas", "Overbridge"],
    ["pvr-lulu-tvm", "PVR Lulu Mall", "Akkulam"],
    ["pvr-kripa", "PVR Kripa", "Thampanoor"],
    ["new-theatre", "New Theatre", "Thampanoor"],
  ],
};

const DEFAULT_THEATERS: readonly TheaterDef[] = [
  ["grand", "Grand Talkies", "Town Centre"],
  ["regal", "Regal Cinemas", "Main Road"],
  ["star", "Star Multiplex", "Bypass"],
  ["lotus", "Lotus Screens", "East"],
  ["galaxy", "Galaxy IMAX", "Mall Road"],
];

function theatersForCity(cityId: string): readonly TheaterDef[] {
  return CITY_THEATERS[cityId] ?? DEFAULT_THEATERS;
}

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
    listTheaters: async (cityId) =>
      theatersForCity(cityId).map(([id, name, area]) => ({ id: `${cityId}-${id}`, name, area })),
    async getShowtimes({ cityId, movieId, date }) {
      const now = clock();
      if (daysBetween(localDate(now), date) > 2 || date < localDate(now)) return [];
      return theatersForCity(cityId).flatMap(([id, name, area]): ProviderShow[] => {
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
            format: id === "galaxy" || id.includes("pvr") || id.includes("aries") ? "IMAX 3D" : time === "14:15" ? "2D" : "3D",
            language: "Malayalam",
            status,
            bookingUrl: `https://example.com/demo/${movieId}/${date}/${id}`,
          };
        });
      });
    },
  };
}

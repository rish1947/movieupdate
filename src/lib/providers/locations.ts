/** Shared by the live and demo sources. Kerala names are "District — Town". */
export const CITIES: readonly [string, string][] = [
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

/** Towns SerpApi lists under another spelling, or not at all (then a neighbouring place is used). */
const SEARCH_FROM: Record<string, string> = {
  mattannur: "Kannur, Kerala, India",
  kuthuparamba: "Thalassery, Kerala, India",
  nileshwaram: "Kanhangad, Kerala, India",
  mukkam: "Kozhikode, Kerala, India",
  "sulthan-bathery": "Kalpetta, Kerala, India",
  mananthavady: "Manantavadi, Kerala, India",
  kattappana: "Idukki, Kerala, India",
  adimali: "Idukki, Kerala, India",
  vaikom: "Vaikam, Kerala, India",
  kanjirappally: "Kanjirapalli, Kerala, India",
  mavelikkara: "Mavelikara, Kerala, India",
  karunagappally: "Karunagappalli, Kerala, India",
  anchal: "Edamulackal, Kerala, India",
  bengaluru: "Bengaluru, Karnataka, India",
  chennai: "Chennai, Tamil Nadu, India",
  coimbatore: "Coimbatore, Tamil Nadu, India",
  mangaluru: "Mangaluru, Karnataka, India",
  mysuru: "Mysuru, Karnataka, India",
  mumbai: "Mumbai, Maharashtra, India",
  hyderabad: "Hyderabad, Telangana, India",
  "delhi-ncr": "New Delhi, Delhi, India",
};

/** The town to name in a search, and the SerpApi location to search from. */
export function searchPlace(cityId: string) {
  const name = CITIES.find(([id]) => id === cityId)?.[1];
  if (!name) throw new Error(`Unknown place "${cityId}"`);
  const town = name.split(" — ").at(-1)!;
  return { town, location: SEARCH_FROM[cityId] ?? `${town}, Kerala, India` };
}

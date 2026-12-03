/** San Diego County service area — cities supported for address + parcel lookup */

export const SD_COUNTY_BBOX = {
  minLon: -117.65,
  minLat: 32.53,
  maxLon: -116.9,
  maxLat: 33.5,
};

/** @deprecated use SD_COUNTY_BBOX */
export const SD_METRO_BBOX = SD_COUNTY_BBOX;

const METRO_COUNTIES = new Set(["san diego"]);

/** Official service-area cities (user-facing) */
export const SERVICE_AREA_CITIES = [
  "Carlsbad",
  "Encinitas",
  "Oceanside",
  "Solana Beach",
  "Del Mar",
  "Escondido",
  "San Marcos",
  "Vista",
  "Poway",
  "San Diego",
  "La Mesa",
  "Lemon Grove",
  "Santee",
  "Chula Vista",
  "Coronado",
  "Imperial Beach",
  "National City",
] as const;

const SERVICE_AREA_SET = new Set(
  [...SERVICE_AREA_CITIES, "La Jolla"].map((c) => c.toLowerCase()),
);

/** SanGIS situs community aliases (neighborhood → official community name) */
export const COMMUNITY_ALIASES: Record<string, string> = {
  "LA JOLLA": "SAN DIEGO",
  "PACIFIC BEACH": "SAN DIEGO",
  "OCEAN BEACH": "SAN DIEGO",
  "MISSION BEACH": "SAN DIEGO",
  "POINT LOMA": "SAN DIEGO",
  "NORTH PARK": "SAN DIEGO",
  "SOUTH PARK": "SAN DIEGO",
  "NORMAL HEIGHTS": "SAN DIEGO",
  "CLAIREMONT": "SAN DIEGO",
  "MIRA MESA": "SAN DIEGO",
  "SCRIPPS RANCH": "SAN DIEGO",
  "RANCHO PENASQUITOS": "SAN DIEGO",
  "LOGAN HEIGHTS": "SAN DIEGO",
  "HILLCREST": "SAN DIEGO",
  "UNIVERSITY CITY": "SAN DIEGO",
  "CARMEL VALLEY": "SAN DIEGO",
  "BAY PARK": "SAN DIEGO",
  "KEARNY MESA": "SAN DIEGO",
  "TIERRASANTA": "SAN DIEGO",
  "PARADISE HILLS": "SAN DIEGO",
  "ENCANTO": "SAN DIEGO",
  "ROLANDO": "SAN DIEGO",
  "COLLEGE AREA": "SAN DIEGO",
  "MISSION VALLEY": "SAN DIEGO",
  "SERRA MESA": "SAN DIEGO",
  "DEL MAR HEIGHTS": "DEL MAR",
  "CARDIFF": "ENCINITAS",
  "CARDIFF BY THE SEA": "ENCINITAS",
  "LEUCADIA": "ENCINITAS",
  "OLIVENHAIN": "ENCINITAS",
  "RANCHO SANTA FE": "RANCHO SANTA FE",
  "BONITA": "BONITA",
};

export function resolveCommunity(city: string): string {
  const normalized = city.trim().toUpperCase();
  return COMMUNITY_ALIASES[normalized] ?? normalized;
}

export function isMetroCounty(county: string | undefined): boolean {
  if (!county) return true;
  return METRO_COUNTIES.has(county.toLowerCase().replace(" county", "").trim());
}

export function isServiceAreaCity(city: string | undefined): boolean {
  if (!city?.trim()) return false;
  return SERVICE_AREA_SET.has(city.trim().toLowerCase());
}

export const SD_METRO_CITIES = [...SERVICE_AREA_CITIES, "La Jolla"];

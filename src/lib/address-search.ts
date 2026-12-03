import { enrichGeocodedAddress, extractHouseNumber } from "./address-enrich";
import type { PropertyAddress } from "./types";
import { geocodeSearchText, isCaliforniaState, parseAddressInput } from "./address-parse";
import { isMetroCounty, isServiceAreaCity, resolveCommunity, SD_COUNTY_BBOX } from "./sd-metro";

interface PhotonFeature {
  properties: {
    housenumber?: string;
    street?: string;
    locality?: string;
    city?: string;
    county?: string;
    state?: string;
    postcode?: string;
    countrycode?: string;
    type?: string;
    osm_value?: string;
  };
  geometry: {
    coordinates: [number, number];
  };
}

export interface AddressSuggestion {
  label: string;
  address: PropertyAddress;
  source: "photon" | "nominatim" | "parsed";
}

function parsedFallbackSuggestion(
  query: string,
  city?: string,
  zip?: string,
): AddressSuggestion | null {
  const parsed = parseAddressInput(query);
  const street = geocodeSearchText(parsed.street || query.split(",")[0]?.trim() || "");
  const cityName = city || parsed.city;
  const zipCode = zip || parsed.zip;
  if (!extractHouseNumber(street) || !cityName?.trim()) return null;

  const address: PropertyAddress = {
    formatted: [street, cityName, "CA", zipCode].filter(Boolean).join(", "),
    street,
    city: cityName,
    state: "CA",
    zip: zipCode?.slice(0, 5),
  };
  return {
    label: address.formatted,
    address,
    source: "parsed",
  };
}

function buildLabel(parts: {
  housenumber?: string;
  street?: string;
  city?: string;
  state?: string;
  postcode?: string;
}): string {
  const line = [parts.housenumber, parts.street].filter(Boolean).join(" ").trim();
  const tail = [parts.city, parts.state === "CA" ? "CA" : parts.state, parts.postcode]
    .filter(Boolean)
    .join(", ");
  return tail ? `${line}, ${tail}` : line;
}

function featureToAddress(
  street: string,
  city: string | undefined,
  zip: string | undefined,
  props: PhotonFeature["properties"],
  coords: [number, number],
): PropertyAddress {
  const streetLine = [props.housenumber, props.street].filter(Boolean).join(" ").trim();
  const cityName = props.city || props.locality || city || "";
  const [lng, lat] = coords;
  return {
    formatted: buildLabel({
      housenumber: props.housenumber,
      street: props.street,
      city: cityName,
      state: "CA",
      postcode: props.postcode ?? zip,
    }),
    street: streetLine || street || undefined,
    city: cityName || undefined,
    state: "CA",
    zip: (props.postcode ?? zip)?.slice(0, 5),
    lat,
    lng,
  };
}

function scorePhotonFeature(
  f: PhotonFeature,
  houseNumber?: string,
  zip?: string,
  city?: string,
): number {
  const p = f.properties;
  let score = 0;
  if (p.housenumber) score += 100;
  if (p.type === "house" || p.osm_value === "yes") score += 60;
  if (p.street && p.housenumber) score += 40;
  if (houseNumber && p.housenumber === houseNumber) score += 80;
  if (zip && p.postcode?.startsWith(zip)) score += 50;
  if (city) {
    const want = resolveCommunity(city);
    const got = resolveCommunity(p.city || p.locality || "");
    if (got.includes(want) || want.includes(got)) score += 70;
    if (isServiceAreaCity(p.city || p.locality || city)) score += 20;
  }
  if (p.osm_value === "residential" && !p.housenumber) score -= 50;
  if (!p.housenumber && !p.street) score -= 80;
  return score;
}

async function searchPhoton(
  query: string,
  city?: string,
  zip?: string,
): Promise<AddressSuggestion[]> {
  const parsed = parseAddressInput(query);
  const streetQ = geocodeSearchText(parsed.street || query);
  const cityQ = city || parsed.city;
  const zipQ = zip || parsed.zip;
  const houseNumber = extractHouseNumber(streetQ);

  const q = [streetQ, cityQ, zipQ, "California"].filter(Boolean).join(", ");
  const url = new URL("https://photon.komoot.io/api/");
  url.searchParams.set("q", q);
  url.searchParams.set("limit", "12");
  url.searchParams.set(
    "bbox",
    `${SD_COUNTY_BBOX.minLon},${SD_COUNTY_BBOX.minLat},${SD_COUNTY_BBOX.maxLon},${SD_COUNTY_BBOX.maxLat}`,
  );

  const res = await fetch(url.toString(), { next: { revalidate: 3600 } });
  if (!res.ok) return [];

  const data = (await res.json()) as { features?: PhotonFeature[] };
  const features = (data.features ?? [])
    .filter((f) => f.properties.countrycode === "US")
    .filter((f) => isCaliforniaState(f.properties.state))
    .filter((f) => isMetroCounty(f.properties.county))
    .sort((a, b) => scorePhotonFeature(b, houseNumber, zipQ, cityQ) - scorePhotonFeature(a, houseNumber, zipQ, cityQ));

  const withHouse = features.filter((f) => f.properties.housenumber);
  const ranked = (withHouse.length ? withHouse : features).slice(0, 8);

  return ranked.map((f) => {
    const address = featureToAddress(streetQ, cityQ, zipQ, f.properties, f.geometry.coordinates);
    return {
      label: address.formatted || buildLabel(f.properties),
      address,
      source: "photon" as const,
    };
  });
}

interface NominatimResult {
  display_name: string;
  lat: string;
  lon: string;
  address?: {
    house_number?: string;
    road?: string;
    city?: string;
    town?: string;
    village?: string;
    postcode?: string;
    county?: string;
    state?: string;
  };
}

async function searchNominatim(
  query: string,
  city?: string,
  zip?: string,
): Promise<AddressSuggestion[]> {
  const parsed = parseAddressInput(query);
  const streetQ = geocodeSearchText(parsed.street || query);
  const cityQ = city || parsed.city;
  const zipQ = zip || parsed.zip;
  const q = [streetQ, cityQ, "CA", zipQ].filter(Boolean).join(", ");

  const url = new URL("https://nominatim.openstreetmap.org/search");
  url.searchParams.set("format", "json");
  url.searchParams.set("addressdetails", "1");
  url.searchParams.set("limit", "6");
  url.searchParams.set("countrycodes", "us");
  url.searchParams.set("viewbox", `${SD_COUNTY_BBOX.minLon},${SD_COUNTY_BBOX.maxLat},${SD_COUNTY_BBOX.maxLon},${SD_COUNTY_BBOX.minLat}`);
  url.searchParams.set("bounded", "1");
  url.searchParams.set("q", q);

  const res = await fetch(url.toString(), {
    headers: { "User-Agent": "BlueOceanEstimateTool/1.0 (internal office quotes)" },
    next: { revalidate: 3600 },
  });
  if (!res.ok) return [];

  const results = (await res.json()) as NominatimResult[];
  return results
    .filter((r) => r.address?.house_number || r.address?.road)
    .map((r) => {
      const a = r.address ?? {};
      const cityName = a.city || a.town || a.village || cityQ || "";
      const streetLine = [a.house_number, a.road].filter(Boolean).join(" ").trim();
      const address: PropertyAddress = {
        formatted: r.display_name,
        street: streetLine || streetQ,
        city: cityName || undefined,
        state: "CA",
        zip: (a.postcode ?? zipQ)?.slice(0, 5),
        lat: parseFloat(r.lat),
        lng: parseFloat(r.lon),
      };
      return {
        label: [streetLine, cityName, "CA", address.zip].filter(Boolean).join(", "),
        address,
        source: "nominatim" as const,
      };
    });
}

export async function searchAddressSuggestions(
  query: string,
  city?: string,
  zip?: string,
): Promise<AddressSuggestion[]> {
  const parsed = parseAddressInput(query);
  const cityQ = city || parsed.city;
  const zipQ = zip || parsed.zip;

  const photon = await searchPhoton(query, cityQ, zipQ);
  const hasHouse = photon.some((p) => p.address.street && /^\d/.test(p.address.street));

  let results = photon;
  if (!hasHouse || photon.length < 4) {
    const nominatim = await searchNominatim(query, cityQ, zipQ);
    const merged = [...photon];
    for (const n of nominatim) {
      const dupKey = `${n.address.street}|${n.address.city}|${n.address.zip}`;
      if (!merged.some((m) => `${m.address.street}|${m.address.city}|${m.address.zip}` === dupKey)) {
        merged.push(n);
      }
    }
    results = merged.slice(0, 8);
  }

  if (!results.length || !results.some((r) => r.address.street && /^\d/.test(r.address.street))) {
    const fallback = parsedFallbackSuggestion(query, cityQ, zipQ);
    if (fallback) results = [fallback, ...results].slice(0, 8);
  }

  return results.map((item) => {
    const enriched = enrichGeocodedAddress(item.address, query, cityQ, zipQ);
    const label = [enriched.street, enriched.city, "CA", enriched.zip].filter(Boolean).join(", ");
    return {
      ...item,
      label: label || item.label,
      address: enriched,
    };
  });
}

/** @deprecated use searchAddressSuggestions */
export const searchPhotonSuggestions = searchAddressSuggestions;

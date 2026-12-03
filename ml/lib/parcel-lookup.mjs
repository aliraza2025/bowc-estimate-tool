import fs from "node:fs/promises";
import path from "node:path";

const PARCELS_URL =
  "https://webmaps.sandiego.gov/arcgis/rest/services/GeocoderMerged/MapServer/1/query";

const COMMUNITY_ALIASES = {
  "LA JOLLA": "SAN DIEGO",
  "PACIFIC BEACH": "SAN DIEGO",
  "OCEAN BEACH": "SAN DIEGO",
  "POINT LOMA": "SAN DIEGO",
  "CARDIFF BY THE SEA": "ENCINITAS",
  "CARDIFF": "ENCINITAS",
  "LEUCADIA": "ENCINITAS",
  "DEL MAR HEIGHTS": "DEL MAR",
};

function escapeArcGisLiteral(value) {
  return value.replace(/'/g, "''");
}

function zip5(zip) {
  return String(zip ?? "").trim().slice(0, 5);
}

function resolveCommunity(city) {
  const n = String(city ?? "").trim().toUpperCase();
  return COMMUNITY_ALIASES[n] ?? n;
}

function parseStreetLine(street) {
  const trimmed = String(street ?? "").trim();
  const match = trimmed.match(/^(\d+[A-Za-z]?)\s+(.+)$/);
  if (!match) {
    const token =
      trimmed
        .replace(/\b(st|street|ave|avenue|dr|drive|rd|road|blvd|boulevard|ln|lane|ct|court|pl|place)\b\.?/gi, "")
        .trim()
        .split(/\s+/)[0]
        ?.toUpperCase() ?? "";
    return { streetToken: token };
  }
  const num = parseInt(match[1], 10);
  const token =
    match[2]
      .replace(/\b(st|street|ave|avenue|dr|drive|rd|road|blvd|boulevard|ln|lane|ct|court|pl|place)\b\.?/gi, "")
      .trim()
      .split(/\s+/)[0]
      ?.toUpperCase() ?? "";
  return { houseNumber: Number.isFinite(num) ? num : undefined, streetToken: token };
}

function buildWhere(address, skipCommunity = false) {
  const { houseNumber, streetToken } = parseStreetLine(address.street);
  const parts = [];
  if (houseNumber != null) parts.push(`SITUS_ADDRESS = ${houseNumber}`);
  if (streetToken) parts.push(`SITUS_STREET LIKE '%${escapeArcGisLiteral(streetToken)}%'`);
  if (!skipCommunity && address.city) {
    parts.push(`SITUS_COMMUNITY LIKE '%${escapeArcGisLiteral(resolveCommunity(address.city))}%'`);
  }
  if (address.zip) parts.push(`SITUS_ZIP LIKE '${escapeArcGisLiteral(zip5(address.zip))}%'`);
  return parts.join(" AND ");
}

function parseNumeric(raw) {
  if (raw == null) return undefined;
  const n = typeof raw === "number" ? raw : parseInt(String(raw).trim(), 10);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

async function queryParcel(where) {
  const url = new URL(PARCELS_URL);
  url.searchParams.set("where", where);
  url.searchParams.set("outFields", "USABLE_SQ_FEET,BEDROOMS,BATHS,TOTAL_LVG_AREA");
  url.searchParams.set("f", "json");
  url.searchParams.set("resultRecordCount", "3");

  const res = await fetch(url.toString());
  if (!res.ok) return null;
  const data = await res.json();
  const attrs = data.features?.[0]?.attributes;
  if (!attrs) return null;

  const sqft = parseNumeric(attrs.USABLE_SQ_FEET) ?? parseNumeric(attrs.TOTAL_LVG_AREA);
  const bedrooms = parseNumeric(attrs.BEDROOMS);
  const bathrooms = parseNumeric(attrs.BATHS);
  const stories = sqft && sqft >= 2500 ? 2 : sqft && sqft < 1400 ? 1 : 2;

  return {
    sqft: sqft ?? 2000,
    bedrooms: bedrooms ?? 3,
    bathrooms: bathrooms ?? 2,
    stories,
    parcelFound: sqft != null,
  };
}

export async function lookupParcel(address) {
  const where = buildWhere(address);
  if (!where) return { sqft: 2000, bedrooms: 3, bathrooms: 2, stories: 2, parcelFound: false };

  let result = await queryParcel(where);
  if (!result && address.city) {
    result = await queryParcel(buildWhere(address, true));
  }
  return result ?? { sqft: 2000, bedrooms: 3, bathrooms: 2, stories: 2, parcelFound: false };
}

export async function loadParcelCache(cacheFile) {
  try {
    const raw = await fs.readFile(cacheFile, "utf8");
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

export async function saveParcelCache(cacheFile, cache) {
  await fs.mkdir(path.dirname(cacheFile), { recursive: true });
  await fs.writeFile(cacheFile, `${JSON.stringify(cache, null, 2)}\n`);
}

export function cacheKey(address) {
  return `${String(address.street).toLowerCase()}|${String(address.city).toLowerCase()}|${zip5(address.zip)}`;
}

export async function enrichAddresses(addresses, cacheFile, { concurrency = 10, onProgress } = {}) {
  const cache = await loadParcelCache(cacheFile);
  const keys = [...new Set(addresses.map(cacheKey))];
  let done = 0;

  async function worker(addr) {
    const key = cacheKey(addr);
    if (cache[key]) {
      done += 1;
      if (onProgress) onProgress(done, keys.length);
      return cache[key];
    }
    const result = await lookupParcel(addr);
    cache[key] = result;
    done += 1;
    if (onProgress) onProgress(done, keys.length);
    return result;
  }

  const queue = [...addresses];
  const unique = new Map();
  for (const a of queue) unique.set(cacheKey(a), a);

  const list = [...unique.values()];
  for (let i = 0; i < list.length; i += concurrency) {
    const batch = list.slice(i, i + concurrency);
    await Promise.all(batch.map((a) => worker(a)));
    if (i % 50 === 0) await saveParcelCache(cacheFile, cache);
  }
  await saveParcelCache(cacheFile, cache);
  return cache;
}

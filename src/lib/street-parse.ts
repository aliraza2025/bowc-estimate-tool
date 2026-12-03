/** Parse street lines for SanGIS situs field matching */

const SUFFIX_RE =
  /\b(street|st|avenue|ave|boulevard|blvd|drive|dr|road|rd|lane|ln|way|court|ct|place|pl|circle|cir|terrace|ter|parkway|pkwy|trail|trl|loop|lp|highway|hwy|circle|cir)\b\.?/gi;

const DIRECTION_RE = /\b(north|south|east|west|n|s|e|w|ne|nw|se|sw)\b\.?/gi;

const UNIT_RE = /\s*#\s*[\w-]+|\s*\b(apt|apartment|unit|ste|suite)\s*\.?\s*[\w-]+/gi;

export function parseStreetLine(street: string): {
  houseNumber?: number;
  streetToken: string;
  streetTokens: string[];
} {
  const cleaned = street.replace(UNIT_RE, "").trim();
  const match = cleaned.match(/^(\d+[A-Za-z]?)\s+(.+)$/);
  if (!match) {
    const tokens = extractStreetTokens(cleaned);
    return { streetToken: tokens[0] ?? "", streetTokens: tokens };
  }
  const num = parseInt(match[1], 10);
  const tokens = extractStreetTokens(match[2]);
  return {
    houseNumber: Number.isFinite(num) ? num : undefined,
    streetToken: tokens[0] ?? "",
    streetTokens: tokens,
  };
}

export function extractStreetTokens(raw: string): string[] {
  const stripped = raw
    .replace(SUFFIX_RE, " ")
    .replace(DIRECTION_RE, " ")
    .replace(/[^a-zA-Z0-9\s]/g, " ")
    .trim()
    .toUpperCase();

  const words = stripped.split(/\s+/).filter(Boolean);
  const tokens: string[] = [];

  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (w.length < 2) continue;
    tokens.push(w);
    // Spanish / compound: "CAMINO DEL ORO" → also try "ORO", "CAMINO ORo"
    if (i + 2 < words.length && ["DEL", "DE", "LA", "LOS", "LAS", "SAN"].includes(words[i + 1])) {
      const compound = `${w} ${words[i + 1]} ${words[i + 2]}`;
      tokens.push(compound);
      tokens.push(words[i + 2]);
      i += 2;
    }
  }

  return [...new Set(tokens)].filter((t) => t.length >= 2);
}

export function normalizeStreetToken(raw: string): string {
  return extractStreetTokens(raw)[0] ?? "";
}

export function streetMatchScore(situsStreet: string | undefined, tokens: string[]): number {
  if (!situsStreet || !tokens.length) return 0;
  const situs = situsStreet.toUpperCase().trim();
  let best = 0;
  for (const token of tokens) {
    if (situs === token) best = Math.max(best, 100);
    else if (situs.includes(token) || token.includes(situs)) best = Math.max(best, 80);
    else if (token.length >= 4 && situs.startsWith(token.slice(0, 4))) best = Math.max(best, 40);
  }
  return best;
}

export function normalizeCommunity(city: string): string {
  return city.trim().toUpperCase();
}

export function zip5(zip: string): string {
  return zip.trim().slice(0, 5);
}

export function escapeArcGisLiteral(value: string): string {
  return value.replace(/'/g, "''");
}

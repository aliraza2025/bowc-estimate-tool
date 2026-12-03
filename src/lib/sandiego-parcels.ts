import { composeFormattedAddress } from "./address";
import { resolveCommunity } from "./sd-metro";
import { propertyTypeFromLandUse } from "./sandiego-land-use";
import type { PropertyKind } from "./property-kind";
import { suggestPropertyKindFromAssessor } from "./property-kind";
import { isResidentialPropertyType, normalizeStories } from "./property-types";
import {
  escapeArcGisLiteral,
  parseStreetLine,
  streetMatchScore,
  zip5,
} from "./street-parse";
import type {
  FeatureCompleteness,
  FieldSource,
  PropertyAddress,
  PropertyInput,
  PropertyLookupResult,
} from "./types";

const PARCELS_QUERY_URL =
  "https://webmaps.sandiego.gov/arcgis/rest/services/GeocoderMerged/MapServer/1/query";

interface ParcelAttributes {
  USABLE_SQ_FEET?: string;
  BEDROOMS?: string;
  BATHS?: string;
  SITUS_ADDRESS?: number;
  SITUS_STREET?: string;
  SITUS_COMMUNITY?: string;
  SITUS_ZIP?: string;
  TOTAL_LVG_AREA?: number;
  ASR_LANDUSE?: number;
  NUCLEUS_USE_CD?: string;
  X_COORD?: number;
  Y_COORD?: number;
}

const DEFAULTS = {
  sqft: 2000,
  bedrooms: 3,
  bathrooms: 2,
  stories: 2,
  propertyType: "Single Family",
};

function parseNumericField(raw?: string | number | null): number | undefined {
  if (raw == null) return undefined;
  const n = typeof raw === "number" ? raw : parseInt(String(raw).trim(), 10);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

/** SanGIS often stores 3.5 baths as "35" without a decimal. */
function parseBathsField(raw?: string | number | null): number | undefined {
  if (raw == null) return undefined;
  const text = String(raw).trim();
  if (text.includes(".")) {
    const f = parseFloat(text);
    return Number.isFinite(f) && f > 0 && f <= 15 ? f : undefined;
  }
  const n = parseInt(text, 10);
  if (!Number.isFinite(n) || n <= 0) return undefined;
  if (n >= 10 && n < 100) return n / 10;
  if (n <= 15) return n;
  return undefined;
}

/** Prefer assessor living/build area; USABLE_SQ_FEET is lot/usable land, not house size. */
function inferSqft(attrs: ParcelAttributes): number | undefined {
  return parseNumericField(attrs.TOTAL_LVG_AREA) ?? parseNumericField(attrs.USABLE_SQ_FEET);
}

function inferStories(sqft: number, bedrooms?: number): number {
  if (sqft < 1400) return 1;
  if (bedrooms != null && bedrooms <= 2 && sqft < 2000) return 1;
  return 2;
}

function estimateResidentialSqft(
  rawSqft: number | undefined,
  bedrooms: number | undefined,
  residential: boolean,
): number | undefined {
  if (!rawSqft) return undefined;
  if (residential) return rawSqft;
  if (bedrooms && bedrooms > 0) {
    return Math.min(rawSqft, Math.round(bedrooms * 650 + 900));
  }
  if (rawSqft > 4500) return 2200;
  return rawSqft;
}

interface WhereOptions {
  skipCommunity?: boolean;
  skipZip?: boolean;
  streetToken?: string;
  houseZipOnly?: boolean;
}

function buildWhere(address: PropertyAddress, options?: WhereOptions): string | null {
  const streetLine = address.street ?? address.formatted.split(",")[0] ?? "";
  const { houseNumber, streetTokens } = parseStreetLine(streetLine);
  const token = options?.streetToken ?? streetTokens[0];
  const parts: string[] = [];

  if (houseNumber != null) {
    parts.push(`SITUS_ADDRESS = ${houseNumber}`);
  }
  if (!options?.houseZipOnly && token) {
    parts.push(`SITUS_STREET LIKE '%${escapeArcGisLiteral(token)}%'`);
  }
  if (!options?.skipCommunity && address.city) {
    const community = resolveCommunity(address.city);
    parts.push(`SITUS_COMMUNITY LIKE '%${escapeArcGisLiteral(community)}%'`);
  }
  if (!options?.skipZip && address.zip) {
    parts.push(`SITUS_ZIP LIKE '${escapeArcGisLiteral(zip5(address.zip))}%'`);
  }

  if (parts.length === 0) return null;
  return parts.join(" AND ");
}

function buildWhereStrategies(address: PropertyAddress): string[] {
  const streetLine = address.street ?? address.formatted.split(",")[0] ?? "";
  const { streetTokens } = parseStreetLine(streetLine);
  const strategies: string[] = [];

  const add = (opts?: WhereOptions) => {
    const w = buildWhere(address, opts);
    if (w && !strategies.includes(w)) strategies.push(w);
  };

  add();
  add({ skipZip: true });
  add({ skipCommunity: true });
  add({ skipCommunity: true, skipZip: true });
  for (const token of streetTokens.slice(1, 4)) {
    add({ streetToken: token });
    add({ streetToken: token, skipZip: true });
    add({ streetToken: token, skipCommunity: true });
  }
  add({ houseZipOnly: true });
  add({ houseZipOnly: true, skipZip: true });
  add({ houseZipOnly: true, skipCommunity: true });

  return strategies;
}

async function queryParcels(where: string, limit = 8): Promise<ParcelAttributes[]> {
  const url = new URL(PARCELS_QUERY_URL);
  url.searchParams.set("where", where);
  url.searchParams.set(
    "outFields",
    "USABLE_SQ_FEET,BEDROOMS,BATHS,SITUS_ADDRESS,SITUS_STREET,SITUS_COMMUNITY,SITUS_ZIP,TOTAL_LVG_AREA,ASR_LANDUSE,NUCLEUS_USE_CD",
  );
  url.searchParams.set("f", "json");
  url.searchParams.set("resultRecordCount", String(limit));

  const res = await fetch(url.toString(), { next: { revalidate: 86400 } });
  if (!res.ok) return [];

  const data = (await res.json()) as { features?: { attributes: ParcelAttributes }[] };
  return (data.features ?? []).map((f) => f.attributes);
}

function pickBestParcel(
  features: ParcelAttributes[],
  address: PropertyAddress,
): ParcelAttributes | undefined {
  if (!features.length) return undefined;
  const streetLine = address.street ?? address.formatted.split(",")[0] ?? "";
  const { houseNumber, streetTokens } = parseStreetLine(streetLine);
  const community = address.city ? resolveCommunity(address.city) : "";
  const zip = address.zip ? zip5(address.zip) : "";

  const scored = features.map((f) => {
    let score = streetMatchScore(f.SITUS_STREET, streetTokens);
    if (houseNumber != null && f.SITUS_ADDRESS === houseNumber) score += 50;
    if (community && f.SITUS_COMMUNITY?.toUpperCase().includes(community)) score += 30;
    if (zip && f.SITUS_ZIP?.startsWith(zip)) score += 20;
    if (inferSqft(f)) score += 10;
    return { f, score };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored[0]?.f;
}

async function queryParcelsMultiStrategy(address: PropertyAddress): Promise<{
  features: ParcelAttributes[];
  best?: ParcelAttributes;
}> {
  const seen = new Set<string>();
  const all: ParcelAttributes[] = [];

  for (const where of buildWhereStrategies(address)) {
    const batch = await queryParcels(where);
    for (const f of batch) {
      const key = `${f.SITUS_ADDRESS}|${f.SITUS_STREET}|${f.SITUS_COMMUNITY}|${f.SITUS_ZIP}`;
      if (!seen.has(key)) {
        seen.add(key);
        all.push(f);
      }
    }
    const best = pickBestParcel(all, address);
    if (best && inferSqft(best) && streetMatchScore(best.SITUS_STREET, parseStreetLine(address.street ?? "").streetTokens) >= 40) {
      return { features: all, best };
    }
  }

  return { features: all, best: pickBestParcel(all, address) };
}

function toPropertyInput(
  address: PropertyAddress,
  attrs: ParcelAttributes,
  propertyKind?: PropertyKind,
): { property: PropertyInput; fieldSources: PropertyLookupResult["fieldSources"]; completeness: FeatureCompleteness } {
  const landUse = propertyTypeFromLandUse(attrs.NUCLEUS_USE_CD, attrs.ASR_LANDUSE, propertyKind);
  const bedsRaw = parseNumericField(attrs.BEDROOMS);
  const bathsRaw = parseBathsField(attrs.BATHS);
  const sqftRaw = inferSqft(attrs);
  const sqft = estimateResidentialSqft(sqftRaw, bedsRaw, landUse.residential) ?? DEFAULTS.sqft;
  const hasSqft = sqftRaw != null;
  const hasBeds = bedsRaw != null;
  const hasBaths = bathsRaw != null;
  const stories = hasSqft ? inferStories(sqft, bedsRaw) : DEFAULTS.stories;

  const propertyTypeSource: FieldSource =
    landUse.source === "user" ? "api" : landUse.source === "assessor" ? "api" : "fallback";

  const fieldSources: Partial<Record<"sqft" | "bedrooms" | "bathrooms" | "stories" | "propertyType", FieldSource>> = {
    sqft: hasSqft ? "api" : "fallback",
    bedrooms: hasBeds ? "api" : "fallback",
    bathrooms: hasBaths ? "api" : "fallback",
    stories: hasSqft ? "api" : "fallback",
    propertyType: propertyTypeSource,
  };

  const imputedFields = Object.entries(fieldSources)
    .filter(([, source]) => source === "fallback")
    .map(([field]) => field);

  return {
    property: {
      address: {
        ...address,
        formatted: composeFormattedAddress(address),
        state: address.state ?? "CA",
      },
      sqft,
      stories: normalizeStories(stories),
      bedrooms: bedsRaw ?? DEFAULTS.bedrooms,
      bathrooms: bathsRaw ?? DEFAULTS.bathrooms,
      propertyType: landUse.propertyType,
    },
    fieldSources,
    completeness: {
      hasSqft,
      hasBeds,
      hasBaths,
      hasStories: hasSqft,
      imputedFields,
      confidencePenalty: Math.min(0.5, imputedFields.length * 0.1),
    },
  };
}

function fallbackResult(
  address: PropertyAddress,
  propertyKind: PropertyKind | undefined,
  message: string,
  warnings: string[] = [],
): PropertyLookupResult {
  const normalized = toPropertyInput(address, {}, propertyKind);
  return {
    found: false,
    residential: true,
    source: "none",
    property: normalized.property,
    fieldSources: normalized.fieldSources,
    completeness: normalized.completeness,
    message,
    warnings,
  };
}

export function applyHomeKindToResult(
  result: PropertyLookupResult,
  propertyKind?: PropertyKind,
): PropertyLookupResult {
  if (!propertyKind || !result.property) return result;

  const landUse = propertyTypeFromLandUse(undefined, undefined, propertyKind);
  const imputed = result.completeness?.imputedFields.filter((f) => f !== "propertyType") ?? [];
  const fieldSources = {
    ...result.fieldSources,
    propertyType: "api" as const,
  };

  return {
    ...result,
    property: {
      ...result.property,
      propertyType: landUse.propertyType,
    },
    fieldSources,
    completeness: result.completeness
      ? {
          ...result.completeness,
          imputedFields: imputed,
          confidencePenalty: Math.min(0.5, imputed.length * 0.1),
        }
      : undefined,
    warnings: (result.warnings ?? []).filter(
      (w) => !w.includes("propertyType") && !w.startsWith("Assessor data missing for: propertyType"),
    ),
  };
}

export async function lookupSanDiegoParcel(
  address: PropertyAddress,
  propertyKind?: PropertyKind,
): Promise<PropertyLookupResult> {
  if (!address.street?.trim() && !address.formatted.trim()) {
    return fallbackResult(address, propertyKind, "Enter a street address in the San Diego County service area.");
  }

  let best: ParcelAttributes | undefined;
  let allFeatures: ParcelAttributes[] = [];

  try {
    const result = await queryParcelsMultiStrategy(address);
    allFeatures = result.features;
    best = result.best;
  } catch {
    return fallbackResult(
      address,
      propertyKind,
      "San Diego GIS lookup failed. Using fallback property values.",
    );
  }

  if (!best) {
    return fallbackResult(
      address,
      propertyKind,
      "No San Diego County parcel found — estimate will use defaults.",
      ["Parcel not found in SanGIS — confidence reduced."],
    );
  }

  const attrs = best;
  const assessorLandUse = propertyTypeFromLandUse(attrs.NUCLEUS_USE_CD, attrs.ASR_LANDUSE);
  const suggestedPropertyKind = suggestPropertyKindFromAssessor(assessorLandUse.propertyType);
  const { property, fieldSources, completeness } = toPropertyInput(address, attrs, propertyKind);
  const residential = isResidentialPropertyType(property.propertyType);
  const warnings: string[] = [];

  if (!propertyKind && suggestedPropertyKind) {
    warnings.push(
      `Assessor shows "${assessorLandUse.propertyType}" — consider selecting ${suggestedPropertyKind} in Property type.`,
    );
  }

  if (!residential) {
    warnings.push("Assessor land use is non-residential — confirm scope before quoting.");
  }
  if (inferSqft(attrs) && property.sqft < (inferSqft(attrs) ?? 0) * 0.85) {
    warnings.push("Building sqft adjusted down for residential window estimate (large commercial parcel).");
  }

  const assessorGaps = completeness.imputedFields.filter((f) => f !== "propertyType");
  if (assessorGaps.length > 0) {
    warnings.push(`Assessor data missing for: ${assessorGaps.join(", ")}. Defaults applied.`);
  }
  if (allFeatures.length > 1) {
    warnings.push(`Multiple parcels matched (${allFeatures.length}); using best street match.`);
  }

  return {
    found: Boolean(inferSqft(attrs)),
    residential,
    property,
    source: "sandiego_gis",
    fieldSources,
    completeness,
    assessorPropertyType: assessorLandUse.propertyType,
    suggestedPropertyKind,
    warnings: warnings.length ? warnings : undefined,
  };
}

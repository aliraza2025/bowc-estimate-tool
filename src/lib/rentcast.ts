import { rentCastAddressQuery } from "./address";
import { isResidentialPropertyType, normalizeStories } from "./property-types";
import type {
  FeatureCompleteness,
  FieldSource,
  PropertyAddress,
  PropertyInput,
  PropertyLookupResult,
} from "./types";

interface RentCastRecord {
  propertyType?: string;
  bedrooms?: number;
  bathrooms?: number;
  squareFootage?: number;
  floorCount?: number;
}

interface NormalizedProperty {
  property: PropertyInput;
  fieldSources: Partial<Record<"sqft" | "bedrooms" | "bathrooms" | "stories" | "propertyType", FieldSource>>;
  completeness: FeatureCompleteness;
}

const DEFAULTS = {
  sqft: 2000,
  bedrooms: 3,
  bathrooms: 2,
  stories: 2,
  propertyType: "Single Family",
};

function normalizeProperty(address: PropertyAddress, record?: RentCastRecord): NormalizedProperty {
  const hasSqft = Boolean(record?.squareFootage && record.squareFootage > 0);
  const hasBeds = record?.bedrooms != null;
  const hasBaths = record?.bathrooms != null;
  const hasStories = record?.floorCount != null && record.floorCount > 0;
  const hasPropertyType = Boolean(record?.propertyType);

  const fieldSources: NormalizedProperty["fieldSources"] = {
    sqft: hasSqft ? "api" : "fallback",
    bedrooms: hasBeds ? "api" : "fallback",
    bathrooms: hasBaths ? "api" : "fallback",
    stories: hasStories ? "api" : "fallback",
    propertyType: hasPropertyType ? "api" : "fallback",
  };

  const imputedFields = Object.entries(fieldSources)
    .filter(([, source]) => source === "fallback")
    .map(([field]) => field);

  const confidencePenalty = Math.min(0.5, imputedFields.length * 0.12);

  return {
    property: {
      address,
      sqft: hasSqft ? Math.round(record!.squareFootage!) : DEFAULTS.sqft,
      stories: hasStories ? normalizeStories(record!.floorCount) : DEFAULTS.stories,
      bedrooms: hasBeds ? record!.bedrooms : DEFAULTS.bedrooms,
      bathrooms: hasBaths ? record!.bathrooms : DEFAULTS.bathrooms,
      propertyType: hasPropertyType ? record!.propertyType : DEFAULTS.propertyType,
    },
    fieldSources,
    completeness: {
      hasSqft,
      hasBeds,
      hasBaths,
      hasStories,
      imputedFields,
      confidencePenalty,
    },
  };
}

function fallbackResult(address: PropertyAddress, message: string, warnings: string[] = []): PropertyLookupResult {
  const normalized = normalizeProperty(address);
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

export async function lookupRentCast(address: PropertyAddress): Promise<PropertyLookupResult> {
  const apiKey = process.env.RENTCAST_API_KEY;
  if (!apiKey) {
    return fallbackResult(
      address,
      "RentCast API key not configured — using fallback property values.",
      ["Sqft/bed/bath/stories are estimated defaults until RentCast is configured."],
    );
  }

  const query = rentCastAddressQuery(address);
  const url = new URL("https://api.rentcast.io/v1/properties");
  url.searchParams.set("address", query);

  const res = await fetch(url.toString(), {
    headers: {
      Accept: "application/json",
      "X-Api-Key": apiKey,
    },
    next: { revalidate: 86400 },
  });

  if (!res.ok) {
    return fallbackResult(
      address,
      `Property lookup failed (${res.status}) — using fallback property values.`,
      ["Unable to fetch this address from RentCast. Confidence is reduced."],
    );
  }

  const data = (await res.json()) as RentCastRecord | RentCastRecord[];
  const record = Array.isArray(data) ? data[0] : data;
  if (!record) {
    return fallbackResult(
      address,
      "No property record found for this address — using fallback property values.",
      ["Address data is incomplete from API; predictions are lower confidence."],
    );
  }

  const normalized = normalizeProperty(address, record);
  const residential = isResidentialPropertyType(record.propertyType);
  const warnings: string[] = [];
  if (!residential) {
    warnings.push(
      `Property type "${record.propertyType}" may not be residential — confirm before quoting.`,
    );
  }
  if (normalized.completeness.imputedFields.length > 0) {
    warnings.push(
      `Missing API fields filled with defaults: ${normalized.completeness.imputedFields.join(", ")}.`,
    );
  }

  return {
    found: Boolean(record.squareFootage),
    residential,
    property: normalized.property,
    source: "rentcast",
    fieldSources: normalized.fieldSources,
    completeness: normalized.completeness,
    warnings: warnings.length ? warnings : undefined,
  };
}

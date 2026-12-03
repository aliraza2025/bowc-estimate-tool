import { calibrationSummary } from "./calibration";
import {
  EXTERIOR_SHARE_OF_BOTH,
  INTERIOR_SHARE_OF_BOTH,
  bothFromExterior,
  estimateCost,
  interiorFromBoth,
} from "./cost-estimator";
import { hcpSyncSummary } from "./hcp-comps";
import type { PropertyKind } from "./property-kind";
import type {
  EstimatePredictionResult,
  ModelFeatures,
  PricePredictionResult,
  PropertyInput,
  ScopePriceTable,
  ServiceScope,
  LeadSource,
} from "./types";

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function snapPhone(price: number): number {
  return Math.round(price / 5) * 5;
}

function scaleBand(
  band: PricePredictionResult["band"],
  factor: number,
): PricePredictionResult["band"] {
  return {
    low: snapPhone(band.low * factor),
    mid: snapPhone(band.mid * factor),
    high: snapPhone(band.high * factor),
  };
}

function priceForScope(
  exteriorPrice: PricePredictionResult,
  scope: ServiceScope,
): { price: PricePredictionResult; scopePrices: ScopePriceTable } {
  const exterior = exteriorPrice.recommended;
  const both = snapPhone(bothFromExterior(exterior));
  const interior = snapPhone(interiorFromBoth(both));
  const scopePrices: ScopePriceTable = { exterior, both, interior };

  if (scope === "exterior") {
    return { price: exteriorPrice, scopePrices };
  }

  const recommended = scope === "interior_exterior" ? both : interior;
  const factor = recommended / Math.max(1, exterior);
  return {
    scopePrices,
    price: {
      ...exteriorPrice,
      recommended,
      band: scaleBand(exteriorPrice.band, factor),
      exteriorBase: exterior,
      interiorExteriorMultiplier: 1 / EXTERIOR_SHARE_OF_BOTH,
    },
  };
}

/** Cap assessor sqft when it is implausible for beds/baths (bad parcel matches). */
function sanityCapSqft(
  sqft: number,
  bedrooms: number,
  bathrooms: number,
  userProvidedSqft: boolean,
): number {
  if (userProvidedSqft) return clamp(sqft, 500, 8000);
  const typical = 750 + bedrooms * 520 + bathrooms * 110;
  const maxReasonable = clamp(Math.round(typical * 1.35), 1200, 3200);
  if (sqft > maxReasonable) return maxReasonable;
  return clamp(sqft, 500, 4500);
}

function toFeatureRow(
  property: PropertyInput,
  leadSource: LeadSource,
  scope: ServiceScope,
  penalty: number,
  propertyKind?: PropertyKind,
  userProvidedSqft = false,
): ModelFeatures {
  const bedrooms = Math.max(1, property.bedrooms ?? 3);
  const bathrooms = Math.max(1, property.bathrooms ?? 2);
  const rawSqft = Math.max(500, property.sqft || 2000);
  const sqft = sanityCapSqft(rawSqft, bedrooms, bathrooms, userProvidedSqft);
  const stories = Math.max(1, Math.min(3, property.stories || 2));
  const propertyType = property.propertyType ?? "Single Family";

  let missingCount = 0;
  if (!property.sqft) missingCount += 1;
  if (property.bedrooms == null) missingCount += 1;
  if (property.bathrooms == null) missingCount += 1;
  if (!property.stories) missingCount += 1;

  return {
    sqft,
    bedrooms,
    bathrooms,
    stories,
    propertyType,
    leadSource,
    scope,
    missingCount,
    confidencePenalty: penalty,
    propertyKind,
    homeKind: propertyKind,
  };
}

function propertyKindFromProperty(property: PropertyInput): PropertyKind | undefined {
  const t = (property.propertyType ?? "").toLowerCase();
  if (t.includes("townhome") || t.includes("town house")) return "townhome";
  if (t.includes("condo")) return "condo";
  if (t.includes("apartment") || t.includes("multi family") || t.includes("multi-family")) {
    return "apartment";
  }
  if (t.includes("single") || t.includes("house")) return "house";
  return undefined;
}

function confidenceScore(
  penalty: number,
  propertyKind: PropertyKind,
  parcelFound: boolean,
  lookupCellN: number,
  userProvidedSqft: boolean,
): number {
  let score = (1 - penalty) * 100;
  if (propertyKind === "townhome") score += 6;
  if (parcelFound) score += 8;
  if (userProvidedSqft) score += 16;
  if (lookupCellN >= 10) score += 14;
  else if (lookupCellN >= 5) score += 10;
  else if (lookupCellN >= 3) score += 6;
  return Math.round(clamp(score, 58, 96));
}

export function predictEstimate(params: {
  property: PropertyInput;
  leadSource: LeadSource;
  scope: ServiceScope;
  confidencePenalty?: number;
  warnings?: string[];
  propertyKind?: PropertyKind;
  homeKind?: PropertyKind;
  parcelFound?: boolean;
  userProvidedSqft?: boolean;
  serviceAddress?: string;
}): EstimatePredictionResult {
  const propertyKind =
    params.propertyKind ?? params.homeKind ?? propertyKindFromProperty(params.property) ?? "house";
  const features = toFeatureRow(
    params.property,
    params.leadSource,
    params.scope,
    params.confidencePenalty ?? 0,
    propertyKind,
    params.userProvidedSqft ?? false,
  );
  features.userProvidedSqft = params.userProvidedSqft ?? false;
  features.parcelMatched = params.parcelFound ?? false;

  // Exterior OLS (+ comps/lookup) is the source of truth; Both/Interior derived from it.
  const { price: exteriorPrice, exteriorRegression, formula, lookupCellN, lookupWeight } =
    estimateCost({
      features: { ...features, scope: "exterior" },
      propertyKind,
      scope: "exterior",
      leadSource: params.leadSource,
      serviceAddress: params.serviceAddress,
    });

  const { price, scopePrices } = priceForScope(exteriorPrice, params.scope);

  const warnings = [...(params.warnings ?? [])];
  warnings.push(calibrationSummary());
  const hcpSync = hcpSyncSummary();
  if (hcpSync) warnings.push(hcpSync);
  warnings.push(...formula);

  if (params.scope === "interior_exterior") {
    warnings.push(
      `Both = exterior $${scopePrices.exterior} ÷ ${EXTERIOR_SHARE_OF_BOTH} → $${scopePrices.both}`,
    );
  } else if (params.scope === "interior") {
    warnings.push(
      `Interior = both $${scopePrices.both} × ${INTERIOR_SHARE_OF_BOTH} → $${scopePrices.interior}`,
    );
  }

  if (features.missingCount > 0) {
    warnings.push(
      `${features.missingCount} property field(s) used defaults — confirm sqft, beds, and baths on the call.`,
    );
  }

  if (propertyKind === "townhome") {
    warnings.push("Townhome quotes use HOA-calibrated regression benchmarks.");
  }

  return {
    property: {
      ...params.property,
      sqft: features.sqft,
      stories: features.stories,
      bedrooms: features.bedrooms,
      bathrooms: features.bathrooms,
      propertyType: features.propertyType,
    },
    features,
    confidenceScore: confidenceScore(
      features.confidencePenalty,
      propertyKind,
      params.parcelFound ?? false,
      lookupCellN,
      features.userProvidedSqft ?? false,
    ),
    warnings,
    price,
    scopePrices,
    cost: {
      exteriorRegression,
      formula,
    },
  };
}

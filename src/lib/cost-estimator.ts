import { addressLookupWeight, addressScopedPrice } from "./address-pricing";
import artifacts from "../../data/model-artifacts.json";
import rules from "../../data/rules.json";
import {
  calibratedBenchmark,
  calibratedBundlePrice,
  calibratedHoursPerSurface,
} from "./calibration";
import {
  hcpApiLookupWeight,
  hcpApiScopedPrice,
  hcpHoursRatePrice,
  hcpHoursRateWeight,
} from "./hcp-comps";
import { benchmarkForKind, estimatePanes } from "./pane-estimator";
import {
  lookupExteriorPrice,
  lookupScopedPrice,
  snapToPriceLadderUp,
} from "./lookup-pricing";
import type { PropertyKind } from "./property-kind";
import type {
  ConfidenceBand,
  LeadSource,
  ModelFeatures,
  PricePredictionResult,
  ServiceScope,
} from "./types";

export const EXTERIOR_SHARE_OF_BOTH = 0.6;
export const INTERIOR_SHARE_OF_BOTH = 0.4;
/** Both = exterior ÷ 0.6  (exterior is 60% of a full both job) */
export const INTERIOR_EXTERIOR_MULTIPLIER = 1 / EXTERIOR_SHARE_OF_BOTH;
/** Interior = both × 0.4 = exterior × (0.4 / 0.6) */
export const INTERIOR_ONLY_MULTIPLIER = INTERIOR_SHARE_OF_BOTH / EXTERIOR_SHARE_OF_BOTH;

type ExteriorModel = {
  intercept: number;
  coefficients: Record<string, number>;
  version?: string;
};

type ArtifactsFile = typeof artifacts & {
  exteriorPriceModel?: ExteriorModel;
  interiorPriceModel?: ExteriorModel | null;
  interiorExteriorPriceModel?: ExteriorModel | null;
  interiorOnlyMultiplier?: number;
  interiorExteriorMultiplier?: number;
};

const art = artifacts as ArtifactsFile;
const exteriorModel: ExteriorModel =
  art.exteriorPriceModel ?? (art.priceModel as ExteriorModel);
// Keep Exterior OLS as the only regression source (Both/Interior derived from it).
const interiorOnlyMultiplier = INTERIOR_ONLY_MULTIPLIER;
const ieMultiplier = INTERIOR_EXTERIOR_MULTIPLIER;

export function regressionScopedPrice(features: ModelFeatures, scope: ServiceScope): number {
  return scopePriceFromExterior(regressionExteriorPrice(features), scope);
}

/** Ladder / extra tech time: 2-story +12%, 3-story +22% (from rules.json). */
export function storiesLadderMultiplier(stories: number, scope: ServiceScope): number {
  const level = Math.min(3, Math.max(1, Math.round(stories)));
  const base =
    (rules as { storyMultipliers?: Record<string, number> }).storyMultipliers?.[String(level)] ?? 1;
  if ((scope === "interior_exterior" || scope === "interior") && level >= 2) {
    return base * (1 + (level - 1) * 0.03);
  }
  return base;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function regressionExteriorPrice(features: ModelFeatures): number {
  const coef = exteriorModel.coefficients ?? {};
  const kind = features.propertyKind ?? "house";

  return (
    exteriorModel.intercept +
    (coef.sqft ?? 0) * (features.sqft / 1000) +
    (coef.bedrooms ?? 0) * (features.bedrooms / 5) +
    (coef.bathrooms ?? 0) * (features.bathrooms / 3) +
    (coef.kind_townhome ?? 0) * (kind === "townhome" ? 1 : 0) +
    (coef.kind_condo ?? 0) * (kind === "condo" ? 1 : 0) +
    (coef.kind_apartment ?? 0) * (kind === "apartment" ? 1 : 0) +
    (coef.lead_angi ?? 0) * (features.leadSource === "angi" ? 1 : 0) +
    (coef.lead_lsa ?? 0) * (features.leadSource === "lsa" ? 1 : 0)
  );
}

export function bothFromExterior(exteriorPrice: number): number {
  return exteriorPrice / EXTERIOR_SHARE_OF_BOTH;
}

export function interiorFromBoth(bothPrice: number): number {
  return bothPrice * INTERIOR_SHARE_OF_BOTH;
}

export function scopePriceFromExterior(exteriorPrice: number, scope: ServiceScope): number {
  if (scope === "exterior") return exteriorPrice;
  const both = bothFromExterior(exteriorPrice);
  if (scope === "interior_exterior") return both;
  return interiorFromBoth(both);
}

export function buildFormulaExplanation(
  features: ModelFeatures,
  scope: ServiceScope,
  storiesMultiplier?: number,
  lookupWeight = 0,
  usedLookup = false,
): string[] {
  const lines = [
    `Exterior regression from sqft (${features.sqft.toLocaleString()}), beds (${features.bedrooms}), baths (${features.bathrooms}).`,
  ];
  const stories = Math.max(1, Math.min(3, features.stories));
  if (stories >= 2) {
    const pct = Math.round(((storiesMultiplier ?? storiesLadderMultiplier(stories, scope)) - 1) * 100);
    lines.push(
      `${stories}-story home — ladder premium +${pct}% (extra setup and tech time on upper panes).`,
    );
  }
  if (scope === "interior_exterior") {
    lines.push(`Both = exterior ÷ ${EXTERIOR_SHARE_OF_BOTH} (exterior is 60% of both).`);
  } else if (scope === "interior") {
    lines.push(
      `Interior = both × ${INTERIOR_SHARE_OF_BOTH} (both = exterior ÷ ${EXTERIOR_SHARE_OF_BOTH}).`,
    );
  }
  if (usedLookup) {
    lines.push(`Blended with HCP lookup table (${Math.round(lookupWeight * 100)}% historical match).`);
  }
  return lines;
}

function scopeLabel(scope: ServiceScope): string {
  if (scope === "exterior") return "Exterior";
  if (scope === "interior") return "Interior only";
  return "Both (I&E)";
}

function buildDetailedFormula(params: {
  features: ModelFeatures;
  scope: ServiceScope;
  propertyKind: PropertyKind;
  leadSource: LeadSource;
  scopedRaw: number;
  scopedReg: number;
  usedScopedModel: boolean;
  exteriorRaw: number;
  exteriorReg: number;
  storiesMult: number;
  bundle: number | null;
  regScoped: number;
  scopedLookup: { price: number; cellN: number; source: string; lookupWeight: number };
  blendedScoped: number;
  addressHit: { price: number; n: number; source?: string } | null;
  addrWeight: number;
  hoursRateHit: { price: number; hours: number; rate: number } | null;
  hoursRateWeight: number;
  mergedScoped: number;
  snapped: number;
  price: PricePredictionResult;
}): string[] {
  const f = params.features;
  const lines: string[] = [
    `Inputs: ${f.sqft.toLocaleString()} sqft · ${f.bedrooms} bed · ${f.bathrooms} bath · ${f.stories}-story ${params.propertyKind} · ${scopeLabel(params.scope)} · ${params.leadSource} lead`,
  ];

  if (f.userProvidedSqft) lines.push("Sqft entered manually on the call (higher confidence).");
  if (f.parcelMatched) lines.push("Assessor parcel matched for this address.");

  lines.push(
    params.usedScopedModel
      ? `Step 1 — ${scopeLabel(params.scope)} regression (OLS): $${params.scopedRaw.toFixed(0)}`
      : `Step 1 — Exterior regression (OLS): $${params.exteriorRaw.toFixed(0)}`,
  );

  if (params.storiesMult !== 1) {
    lines.push(
      `Step 2 — ${f.stories}-story ladder ×${params.storiesMult.toFixed(2)}: $${params.scopedReg.toFixed(0)}`,
    );
  } else {
    lines.push(`Step 2 — Single-story (no ladder premium): $${params.scopedReg.toFixed(0)}`);
  }

  if (params.bundle != null && params.scope === "exterior") {
    lines.push(`Angi/LSA soft bundle cap (~110% of list): toward $${(params.bundle * 1.1).toFixed(0)}`);
  }

  if (params.scope === "interior_exterior") {
    lines.push(
      `Step 3 — Both = exterior ÷ ${EXTERIOR_SHARE_OF_BOTH}: $${params.regScoped.toFixed(0)}`,
    );
  } else if (params.scope === "interior") {
    lines.push(
      `Step 3 — Interior = (exterior ÷ ${EXTERIOR_SHARE_OF_BOTH}) × ${INTERIOR_SHARE_OF_BOTH}: $${params.regScoped.toFixed(0)}`,
    );
  }

  const lw = params.scopedLookup.lookupWeight;
  if (lw > 0.05) {
    lines.push(
      `Step 4 — HCP lookup (${params.scopedLookup.source}, n=${params.scopedLookup.cellN} jobs): ${Math.round(lw * 100)}% × $${params.scopedLookup.price.toFixed(0)} + ${Math.round((1 - lw) * 100)}% model → $${params.blendedScoped.toFixed(0)}`,
    );
  } else {
    lines.push(`Step 4 — No strong lookup cell; model price $${params.regScoped.toFixed(0)}`);
  }

  if (params.addressHit) {
    const src = params.addressHit.source === "hcp_api" ? "HCP API comps" : "repeat address";
    lines.push(
      `Step 5 — ${src} (${params.addressHit.n} prior jobs, median $${params.addressHit.price.toFixed(0)}): blended → $${params.mergedScoped.toFixed(0)}`,
    );
  } else if (params.hoursRateHit && params.hoursRateWeight > 0.05) {
    lines.push(
      `Step 5 — Hours×rate (${params.hoursRateHit.hours.toFixed(1)}h × $${params.hoursRateHit.rate.toFixed(0)}/hr = $${params.hoursRateHit.price.toFixed(0)}, ${Math.round(params.hoursRateWeight * 100)}% blend)`,
    );
  }

  if (Math.abs(params.snapped - params.mergedScoped) > 0.5) {
    lines.push(`Snapped to HCP price ladder: $${params.snapped.toFixed(0)}`);
  }

  if (params.price.adjustedByGuardrail) {
    lines.push(
      `Guardrail applied (floor $${params.price.guardrailFloor.toFixed(0)}, ceiling $${params.price.guardrailCeiling.toFixed(0)}): final $${params.price.recommended.toFixed(0)}`,
    );
  } else {
    lines.push(
      `Final: $${params.price.recommended.toFixed(0)} (typical range $${params.price.band.low.toFixed(0)}–$${params.price.band.high.toFixed(0)})`,
    );
  }

  lines.push(`Model version: ${params.price.modelVersion}`);
  return lines;
}

function angiBundleCap(
  exteriorPrice: number,
  sqft: number,
  stories: number,
  propertyKind: PropertyKind,
  leadSource: LeadSource,
): number | null {
  if (!["angi", "lsa"].includes(leadSource)) return null;
  const { surfaces } = estimatePanes(sqft, stories, propertyKind);
  const buf = 5;
  if (surfaces <= 50 + buf) return calibratedBundlePrice(50);
  if (surfaces <= 100 + buf) return calibratedBundlePrice(100);
  return exteriorPrice < calibratedBundlePrice(50) ? calibratedBundlePrice(50) : null;
}

export function applyPriceGuardrails(
  rawPrice: number,
  exteriorBase: number,
  scope: ServiceScope,
  propertyKind: PropertyKind,
  opts?: { accurate?: boolean },
): PricePredictionResult {
  const extBench = benchmarkForKind("exterior", propertyKind);
  let bench: number;
  let floor: number;
  if (scope === "exterior") {
    bench = extBench;
    floor = Math.max(180, extBench * 0.65);
  } else if (scope === "interior") {
    bench = benchmarkForKind("interior", propertyKind);
    floor = Math.max(50, bench * 0.4);
  } else {
    bench = benchmarkForKind("interior_exterior", propertyKind);
    floor = Math.max(180, extBench * 0.65);
  }
  const ceiling = Math.round(Math.max(bench * 2.8, extBench * 3.5) * 100) / 100;

  const accurate = opts?.accurate === true;
  // Accurate path (strong comps / tracking lock): stay near model mid.
  // Otherwise mild high-side bias so CSRs still have room.
  const QUOTE_HIGH_UPLIFT = accurate
    ? 1.0
    : scope === "interior"
      ? 1.04
      : 1.04;
  let center = rawPrice * QUOTE_HIGH_UPLIFT;
  if (scope === "interior" && !accurate) {
    const interiorTarget = Math.max(bench * 1.2, 90);
    center = center * 0.35 + interiorTarget * 0.65;
  }
  const guarded = clamp(center, floor, ceiling);
  const spread = Math.max(scope === "interior" ? 15 : 25, guarded * (scope === "interior" ? 0.12 : 0.08));
  const bandLow = Math.round(Math.max(floor, guarded - spread) * 100) / 100;
  const bandMid = Math.round(guarded * 100) / 100;
  const bandHigh = Math.round(Math.min(ceiling, guarded + spread) * 100) / 100;
  const towardHigh = accurate ? 0.15 : 0.55;
  const rawRecommend = bandMid + (bandHigh - bandMid) * towardHigh;
  const recommended = Math.round(rawRecommend / 5) * 5;

  const version =
    exteriorModel.version ??
    ("version" in exteriorModel ? String((exteriorModel as { version?: string }).version) : "cost-v1");

  return {
    recommended,
    band: {
      low: bandLow,
      mid: bandMid,
      high: bandHigh,
    } satisfies ConfidenceBand,
    guardrailFloor: floor,
    guardrailCeiling: ceiling,
    adjustedByGuardrail: Math.abs(guarded - rawPrice) > 0.01,
    modelVersion: version,
    exteriorBase: Math.round(exteriorBase * 100) / 100,
    interiorExteriorMultiplier: ieMultiplier,
  };
}

export function estimateCost(params: {
  features: ModelFeatures;
  propertyKind: PropertyKind;
  scope: ServiceScope;
  leadSource: LeadSource;
  serviceAddress?: string;
}): {
  price: PricePredictionResult;
  exteriorRegression: number;
  formula: string[];
  lookupCellN: number;
  lookupWeight: number;
} {
  const storiesMult = storiesLadderMultiplier(params.features.stories, params.scope);

  // Always Exterior OLS → derive Both/Interior (no separate scoped regressions).
  const usedScopedModel = false;

  const scopedRaw = regressionScopedPrice(params.features, params.scope);
  let scopedReg = scopedRaw * storiesMult;

  const exteriorRaw = regressionExteriorPrice(params.features);
  let exteriorReg = exteriorRaw * storiesMult;

  const bundle = angiBundleCap(
    exteriorReg,
    params.features.sqft,
    params.features.stories,
    params.propertyKind,
    params.leadSource,
  );
  if (bundle != null && params.scope === "exterior") {
    // Soft cap: allow ~10% above Angi/LSA bundle list so we still quote high.
    const softCap = bundle * 1.1;
    scopedReg = Math.min(scopedReg, softCap);
    exteriorReg = Math.min(exteriorReg, softCap);
  }

  const regScoped = scopedReg;

  const scopedLookup = lookupScopedPrice(
    params.features,
    params.scope,
    params.propertyKind,
    regScoped,
  );
  const { lookupWeight } = scopedLookup;
  const { price: lookupExt } = lookupExteriorPrice(
    params.features,
    params.propertyKind,
    exteriorReg,
  );

  const blendedScoped =
    lookupWeight * scopedLookup.price + (1 - lookupWeight) * regScoped;

  const lookupHit = addressScopedPrice(params.serviceAddress, params.scope);
  const apiHit = hcpApiScopedPrice(params.serviceAddress, params.scope);
  let addressHit: { price: number; n: number; source?: string } | null = null;
  if (lookupHit && apiHit) {
    addressHit =
      apiHit.n >= lookupHit.n
        ? { ...apiHit, source: "hcp_api" }
        : { ...lookupHit, source: "address_lookup" };
  } else if (apiHit) {
    addressHit = { ...apiHit, source: "hcp_api" };
  } else if (lookupHit) {
    addressHit = { ...lookupHit, source: "address_lookup" };
  }

  // Predicted job hours from surfaces × calibrated hours/surface (for hours×rate path).
  const { surfaces } = estimatePanes(
    params.features.sqft,
    params.features.stories,
    params.propertyKind,
  );
  const predictedHours = Math.max(
    0.75,
    Math.min(12, 0.5 + surfaces * calibratedHoursPerSurface(params.scope)),
  );
  // Prefer address-comp median hours when we have a repeating customer.
  const hoursForRate =
    apiHit?.medianHours != null && apiHit.medianHours >= 0.5
      ? apiHit.medianHours
      : predictedHours;
  const hoursRateHit = hcpHoursRatePrice(params.scope, hoursForRate);

  let mergedScoped = blendedScoped;
  let effectiveLookupWeight = lookupWeight;
  let addrWeight = 0;
  let hoursRateWeight = 0;
  if (addressHit) {
    addrWeight =
      addressHit.source === "hcp_api"
        ? hcpApiLookupWeight(addressHit.n)
        : addressLookupWeight(addressHit.n);
    mergedScoped = addrWeight * addressHit.price + (1 - addrWeight) * blendedScoped;
    effectiveLookupWeight = Math.max(lookupWeight, addrWeight);
  } else if (hoursRateHit && params.scope !== "interior") {
    // New address: blend OLS/lookup with hours × $/hr from HCP description stats.
    // Skip for interior-only — hours×rate overshoots the ~$80 median ticket.
    hoursRateWeight = hcpHoursRateWeight();
    if (params.features.parcelMatched) hoursRateWeight = Math.min(0.5, hoursRateWeight + 0.05);
    mergedScoped =
      hoursRateWeight * hoursRateHit.price + (1 - hoursRateWeight) * blendedScoped;
    effectiveLookupWeight = Math.max(lookupWeight, hoursRateWeight);
  }

  // Snap up to the next ladder rung when between steps (prefer higher quote).
  const snapped = snapToPriceLadderUp(mergedScoped);
  const exteriorBase = Math.round((lookupWeight * lookupExt + (1 - lookupWeight) * exteriorReg) * 100) / 100;

  const tightlyComped =
    Boolean(addressHit) &&
    addrWeight >= 0.75 &&
    Math.abs(snapped - (addressHit?.price ?? 0)) / Math.max(1, addressHit?.price ?? 1) <= 0.1;

  const price = applyPriceGuardrails(snapped, exteriorBase, params.scope, params.propertyKind, {
    accurate: tightlyComped,
  });

  const formula = buildDetailedFormula({
    features: params.features,
    scope: params.scope,
    propertyKind: params.propertyKind,
    leadSource: params.leadSource,
    scopedRaw,
    scopedReg,
    usedScopedModel,
    exteriorRaw,
    exteriorReg,
    storiesMult,
    bundle,
    regScoped,
    scopedLookup,
    blendedScoped,
    addressHit,
    addrWeight,
    hoursRateHit,
    hoursRateWeight,
    mergedScoped,
    snapped,
    price,
  });

  return {
    price,
    exteriorRegression: Math.round(exteriorRaw * 100) / 100,
    formula,
    lookupCellN: addressHit ? Math.max(scopedLookup.cellN, addressHit.n) : scopedLookup.cellN,
    lookupWeight: effectiveLookupWeight,
  };
}

export function calibrationBenchmarkForScope(scope: ServiceScope): number {
  return calibratedBenchmark(scope);
}

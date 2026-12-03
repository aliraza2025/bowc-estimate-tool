import hoaCalibration from "../../data/hoa-calibration.json";
import rules from "../../data/rules.json";
import type { PropertyKind } from "./property-kind";
import type { PaneCounts, ServiceScope } from "./types";

type RulesFile = typeof rules & {
  propertyKinds?: {
    townhome?: { paneModel: typeof hoaCalibration.townhomePaneModel; benchmarkInteriorExterior: number };
    apartment?: { sqftCap: number; surfaceMultiplier: number; benchmarkInteriorExterior: number };
    condo?: { sqftCap: number; surfaceMultiplier: number; benchmarkInteriorExterior: number };
  };
  labor?: { billRatePerHour: number; setupHours: number; customerMarkup: number };
  benchmarks?: {
    exteriorOnlyAvg: number;
    interiorExteriorAvg: number;
    townhomeInteriorExterior?: number;
    singleFamilyInteriorExterior?: number;
  };
};

const r = rules as RulesFile;

function sqftBandBase(sqft: number): number {
  for (const band of r.sqftBands) {
    if (sqft >= band.min && (band.max == null || sqft <= band.max)) {
      return band.basePanes;
    }
  }
  return 42;
}

function storyMultiplier(stories: number): number {
  const key = String(Math.min(3, Math.max(1, stories))) as "1" | "2" | "3";
  return r.storyMultipliers[key] ?? 1.12;
}

export function estimateTownhomePanes(sqft: number): PaneCounts {
  const model = hoaCalibration.townhomePaneModel;
  const total = Math.round(
    Math.min(model.maxPanes, Math.max(model.minPanes, model.sqftIntercept + model.sqftSlope * sqft)),
  );
  const mix = model.paneMix;
  return {
    small: Math.max(0, Math.round(total * mix.small)),
    medium: Math.max(1, Math.round(total * mix.medium)),
    large: Math.max(0, Math.round(total * mix.large)),
    skylight: 0,
  };
}

export function estimateHouseSurfaces(sqft: number, stories: number): number {
  const capped = Math.min(sqft, 7500);
  return Math.max(18, Math.round(sqftBandBase(capped) * storyMultiplier(stories)));
}

export function surfacesToPaneCounts(surfaces: number, kind: PropertyKind = "house"): PaneCounts {
  const mix =
    kind === "townhome"
      ? hoaCalibration.townhomePaneModel.paneMix
      : r.paneMix;
  return {
    small: Math.max(0, Math.round(surfaces * mix.small)),
    medium: Math.max(1, Math.round(surfaces * mix.medium)),
    large: Math.max(0, Math.round(surfaces * mix.large)),
    skylight: 0,
  };
}

export function estimatePanes(
  sqft: number,
  stories: number,
  propertyKind: PropertyKind = "house",
): { panes: PaneCounts; surfaces: number } {
  if (propertyKind === "townhome") {
    const panes = estimateTownhomePanes(sqft);
    const surfaces = panes.small + panes.medium + panes.large;
    return { panes, surfaces };
  }

  const paneSqft =
    propertyKind === "house" ? Math.min(sqft, 3800) : Math.min(sqft, 3200);
  const aptCfg = r.propertyKinds?.apartment;
  const condoCfg = r.propertyKinds?.condo;
  let surfaces = estimateHouseSurfaces(paneSqft, stories);
  if (propertyKind === "apartment") {
    surfaces = Math.round(surfaces * (aptCfg?.surfaceMultiplier ?? 0.7));
    surfaces = Math.max(14, surfaces);
  } else if (propertyKind === "condo") {
    surfaces = Math.round(surfaces * (condoCfg?.surfaceMultiplier ?? 0.65));
    surfaces = Math.max(12, surfaces);
  }

  return { panes: surfacesToPaneCounts(surfaces, propertyKind), surfaces };
}

export function paneMixSourceForKind(propertyKind: PropertyKind): string {
  if (propertyKind === "townhome") return "HOA Chula Vista bid data";
  if (propertyKind === "condo") return "House model × 65% (condo exterior discount)";
  if (propertyKind === "apartment") return "House model × 70% (apartment exterior discount)";
  return "House sqft band + story multiplier";
}

export function windowEstimateExplanation(
  sqft: number,
  stories: number,
  propertyKind: PropertyKind,
  surfaces: number,
): string[] {
  if (propertyKind === "townhome") {
    return [
      `Townhome pane total estimated from HOA data: 26.24 + 0.0104 × ${sqft} sqft.`,
      "Stories are not used for townhome pane counts — HOA units share similar layouts.",
    ];
  }

  const lines = [
    `Window count is inferred (not counted on site) from ${sqft.toLocaleString()} sqft and ${stories} stories.`,
    `Base surfaces from sqft band, then × ${stories === 1 ? "1.0" : stories === 2 ? "1.12" : "1.22"} for ${stories}-story height.`,
  ];
  if (propertyKind === "condo") {
    lines.push("Condo discount: × 0.65 — fewer exterior-facing panes than a detached house.");
  } else if (propertyKind === "apartment") {
    lines.push("Apartment discount: × 0.70 — fewer exterior-facing panes than a detached house.");
  }
  lines.push(`Total estimated panes/surfaces: ${surfaces}. Split into small / medium / large by typical mix.`);
  return lines;
}

export function benchmarkForKind(
  scope: ServiceScope,
  propertyKind: PropertyKind,
): number {
  const b = r.benchmarks ?? { exteriorOnlyAvg: 275, interiorExteriorAvg: 350 };
  if (scope === "exterior") {
    if (propertyKind === "townhome") return Math.round((b.townhomeInteriorExterior ?? 300) * 0.78);
    if (propertyKind === "condo") return Math.round(b.exteriorOnlyAvg * 0.82);
    if (propertyKind === "apartment") return Math.round(b.exteriorOnlyAvg * 0.85);
    return b.exteriorOnlyAvg;
  }
  if (scope === "interior") {
    const bInt = (b as { interiorOnlyAvg?: number }).interiorOnlyAvg;
    if (bInt) return bInt;
    return Math.round(benchmarkForKind("exterior", propertyKind) * 0.4);
  }
  if (propertyKind === "townhome") return b.townhomeInteriorExterior ?? 300;
  if (propertyKind === "condo") return r.propertyKinds?.condo?.benchmarkInteriorExterior ?? 268;
  if (propertyKind === "apartment") return r.propertyKinds?.apartment?.benchmarkInteriorExterior ?? 255;
  return b.singleFamilyInteriorExterior ?? b.interiorExteriorAvg;
}

export function laborBillRate(): number {
  return r.labor?.billRatePerHour ?? hoaCalibration.labor.billRatePerHour;
}

export function laborSetupHours(): number {
  return r.labor?.setupHours ?? hoaCalibration.labor.setupHours;
}

export function estimateLaborFromPrice(
  lineItemPrice: number,
  scope: ServiceScope,
  surfaces: number,
  stories: number,
  laborMultiplier = 1,
): number {
  const billRate = laborBillRate();
  const setup = laborSetupHours();
  const scopeFactor = scope === "interior_exterior" ? 1 : 0.72;
  const fromPrice = (lineItemPrice * scopeFactor) / billRate;
  const fromSurfaces = setup + surfaces * (scope === "interior_exterior" ? 0.055 : 0.04);
  const storyAdj = 1 + (Math.max(1, stories) - 1) * 0.06;
  const blended = (fromPrice * 0.55 + fromSurfaces * 0.45) * storyAdj * laborMultiplier;
  return Math.round(Math.min(12, Math.max(1.25, blended)) * 100) / 100;
}

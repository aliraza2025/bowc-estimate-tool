import rules from "../../data/rules.json";
import {
  calibratedBenchmark,
  calibratedBundlePrice,
  calibratedPricePerSurface,
} from "./calibration";
import {
  benchmarkForKind,
  estimateLaborFromPrice,
  estimatePanes,
  paneMixSourceForKind,
  windowEstimateExplanation,
} from "./pane-estimator";
import type { PropertyKind } from "./property-kind";
import { rateForScope } from "./scope-rates";
import { assessStaffing } from "./staffing-assessment";
import type { LeadSource, PaneCounts, ServiceScope, StaffingAssessment, WindowEstimateBreakdown } from "./types";

export function priceFromPanes(panes: PaneCounts, scope: ServiceScope): number {
  const total =
    panes.small * rateForScope(scope, "small") +
    panes.medium * rateForScope(scope, "medium") +
    panes.large * rateForScope(scope, "large");
  return Math.round(total * 100) / 100;
}

export function priceFromSurfaces(surfaces: number, scope: ServiceScope): number {
  return Math.round(surfaces * calibratedPricePerSurface(scope) * 100) / 100;
}

export function recommendAngiBundle(
  surfaces: number,
  leadSource: LeadSource,
  scope: ServiceScope,
): { bundle: "50" | "100" | null; price: number | null } {
  if (scope !== "exterior" || !["angi", "lsa"].includes(leadSource)) {
    return { bundle: null, price: null };
  }
  const buf = rules.bundleBorderlineBuffer;
  if (surfaces <= 50 + buf) return { bundle: "50", price: calibratedBundlePrice(50) };
  if (surfaces <= 100 + buf) return { bundle: "100", price: calibratedBundlePrice(100) };
  return { bundle: null, price: null };
}

export function rulesBasedQuote(params: {
  sqft: number;
  stories: number;
  scope: ServiceScope;
  leadSource: LeadSource;
  propertyKind?: PropertyKind;
}): {
  surfaces: number;
  panes: PaneCounts;
  lineItemPrice: number;
  surfacePrice: number;
  hcpScaledPrice: number;
  recommended: number;
  angiBundle: { bundle: "50" | "100" | null; price: number | null };
  hours: number;
  staffing: StaffingAssessment;
  windows: WindowEstimateBreakdown;
} {
  const kind = params.propertyKind ?? "house";
  const { panes, surfaces } = estimatePanes(params.sqft, params.stories, kind);
  const lineItemPrice = priceFromPanes(panes, params.scope);
  const surfacePrice = priceFromSurfaces(surfaces, params.scope);
  const angiBundle = recommendAngiBundle(surfaces, params.leadSource, params.scope);

  const bench = benchmarkForKind(params.scope, kind);
  const hcpBench = calibratedBenchmark(params.scope);
  const medianSurfaces =
    kind === "townhome" ? 40 : kind === "condo" ? 26 : kind === "apartment" ? 28 : 47;
  const hcpScaledPrice = Math.round(bench * (surfaces / medianSurfaces) * 100) / 100;

  // Townhome: trust pricebook line items (HOA-validated); others: blend
  const lineWeight = kind === "townhome" ? 0.55 : 0.25;
  const surfaceWeight = kind === "townhome" ? 0.2 : 0.45;
  const benchWeight = 1 - lineWeight - surfaceWeight;

  let recommended = Math.round(
    (lineItemPrice * lineWeight + surfacePrice * surfaceWeight + hcpScaledPrice * benchWeight) *
      100,
  ) / 100;

  if (angiBundle.price && angiBundle.price < recommended && params.scope === "exterior") {
    recommended = angiBundle.price;
  }

  const floorBench = kind === "townhome" ? bench : hcpBench;
  recommended = Math.max(floorBench * 0.7, Math.min(floorBench * 2.2, recommended));

  const baseHours = estimateLaborFromPrice(
    lineItemPrice,
    params.scope,
    surfaces,
    params.stories,
  );
  const staffing = assessStaffing({
    stories: params.stories,
    surfaces,
    scope: params.scope,
    propertyKind: kind,
    baseHours,
  });
  const hours = estimateLaborFromPrice(
    lineItemPrice,
    params.scope,
    surfaces,
    params.stories,
    staffing.laborMultiplier,
  );

  const windows: WindowEstimateBreakdown = {
    method: "inferred",
    propertyKind: kind,
    sqft: params.sqft,
    stories: params.stories,
    totalSurfaces: surfaces,
    panes,
    paneMixSource: paneMixSourceForKind(kind),
    priceFromPanes: lineItemPrice,
    priceFromSurfaces: surfacePrice,
    benchmarkScaledPrice: hcpScaledPrice,
    blendWeights: { lineItem: lineWeight, surface: surfaceWeight, benchmark: benchWeight },
    explanation: [
      ...windowEstimateExplanation(params.sqft, params.stories, kind, surfaces),
      `Price blends line-item panes (${Math.round(lineWeight * 100)}%), surface rate (${Math.round(surfaceWeight * 100)}%), and HCP benchmark (${Math.round(benchWeight * 100)}%).`,
    ],
  };

  return {
    surfaces,
    panes,
    lineItemPrice,
    surfacePrice,
    hcpScaledPrice,
    recommended,
    angiBundle,
    hours,
    staffing,
    windows,
  };
}

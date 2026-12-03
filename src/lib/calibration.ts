import calibration from "../../data/calibration.json";
import rules from "../../data/rules.json";
import type { ServiceScope } from "./types";

export type CalibrationData = typeof calibration;

export function getCalibration(): CalibrationData {
  return calibration;
}

export function calibratedBenchmark(scope: ServiceScope): number {
  const cal = getCalibration();
  if (scope === "exterior") return cal.benchmarks.exteriorOnlyAvg;
  if (scope === "interior") {
    return cal.benchmarks.interiorOnlyAvg ?? Math.round(cal.benchmarks.exteriorOnlyAvg * 0.4);
  }
  return cal.benchmarks.interiorExteriorAvg;
}

export function calibratedPricePerSurface(scope: ServiceScope): number {
  const rates = getCalibration().derived.pricePerSurface;
  if (scope === "interior") return rates.exterior * 0.4;
  return rates[scope === "exterior" ? "exterior" : "interior_exterior"];
}

export function calibratedHoursPerSurface(scope: ServiceScope): number {
  const rates = getCalibration().derived.hoursPerSurface;
  if (scope === "interior") return rates.interior_exterior * 0.85;
  return rates[scope === "exterior" ? "exterior" : "interior_exterior"];
}

export function calibratedBundlePrice(surfaces: 50 | 100): number {
  const cal = getCalibration();
  const bundle = cal.bundles[String(surfaces) as "50" | "100"];
  return bundle.observedPrice ?? bundle.listPrice;
}

export function calibrationConfidence(scope: ServiceScope): "low" | "medium" | "high" {
  if (scope === "interior") return "medium";
  const key = scope === "exterior" ? "exterior" : "interior_exterior";
  return getCalibration().confidence[key] as "low" | "medium" | "high";
}

export function calibrationSummary(): string {
  const cal = getCalibration();
  return `HCP-calibrated from ${cal.sourceFile} (${cal.summary.windowJobCount} window jobs, ${cal.summary.totalJobs} total)`;
}

export function legacyBenchmark(scope: ServiceScope): number {
  if (scope === "exterior") return rules.benchmarks.exteriorOnlyAvg;
  if (scope === "interior") {
    const rulesB = rules.benchmarks as { interiorOnlyAvg?: number; exteriorOnlyAvg: number };
    return rulesB.interiorOnlyAvg ?? Math.round(rulesB.exteriorOnlyAvg * 0.4);
  }
  return rules.benchmarks.interiorExteriorAvg;
}

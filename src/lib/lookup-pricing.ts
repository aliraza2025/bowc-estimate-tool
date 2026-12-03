import { readJsonData } from "./json-data-cache";
import type { PropertyKind } from "./property-kind";
import type { ModelFeatures, ServiceScope } from "./types";

type LookupCell = {
  median: number;
  robust?: number;
  p25: number;
  p75: number;
  n: number;
  spreadRatio?: number;
};

type LookupFile = {
  cells: Record<string, LookupCell>;
  scopeFallback: Record<string, number>;
  priceLadder: number[];
  blend: { knownSqft: number; defaultSqft: number; minCellSamples: number };
};

type LookupSource = "cell" | "parent" | "band" | "fallback";
type LookupQuality = "high" | "medium" | "low";

function lookup(): LookupFile {
  return readJsonData<LookupFile>("data/price-lookup.json");
}

function sqftBand(sqft: number): string {
  if (sqft < 1500) return "0-1499";
  if (sqft < 2200) return "1500-2199";
  if (sqft < 3200) return "2200-3199";
  return "3200+";
}

function cellKey(features: ModelFeatures, scope: ServiceScope, propertyKind: PropertyKind): string {
  const baths = Math.min(4, Math.round(features.bathrooms));
  const kind = features.propertyKind ?? propertyKind;
  return `${scope}|${sqftBand(features.sqft)}|${features.bedrooms}|${baths}|${features.stories}|${kind}`;
}

function cellSpread(cell: LookupCell): number {
  if (cell.spreadRatio != null) return cell.spreadRatio;
  return cell.median > 0 ? (cell.p75 - cell.p25) / cell.median : 1;
}

function cellPrice(cell: LookupCell): number {
  const spread = cellSpread(cell);
  if (spread > 0.3 && cell.robust != null) return cell.robust;
  return cell.robust ?? cell.median;
}

function weightedCellMedian(
  entries: [string, LookupCell][],
): { price: number; n: number; spreadRatio: number } | null {
  if (!entries.length) return null;
  const weighted: number[] = [];
  let totalN = 0;
  let spreadSum = 0;
  for (const [, cell] of entries) {
    const price = cellPrice(cell);
    for (let i = 0; i < cell.n; i++) weighted.push(price);
    totalN += cell.n;
    spreadSum += cellSpread(cell) * cell.n;
  }
  if (!weighted.length) return null;
  weighted.sort((a, b) => a - b);
  const m = Math.floor(weighted.length / 2);
  const med = weighted.length % 2 ? weighted[m] : (weighted[m - 1] + weighted[m]) / 2;
  return {
    price: med,
    n: totalN,
    spreadRatio: totalN > 0 ? spreadSum / totalN : 0,
  };
}

function matchCells(prefix: string): [string, LookupCell][] {
  return Object.entries(lookup().cells).filter(([k]) => k.startsWith(prefix));
}

function resolveLookupPrice(
  features: ModelFeatures,
  scope: ServiceScope,
  propertyKind: PropertyKind,
): { price: number; cellN: number; source: LookupSource; spreadRatio: number } {
  const table = lookup();
  const fallback = table.scopeFallback[scope] ?? table.scopeFallback.exterior ?? 250;
  const minSamples =
    scope === "interior"
      ? Math.min(2, table.blend.minCellSamples)
      : table.blend.minCellSamples;
  const kind = features.propertyKind ?? propertyKind;
  const band = sqftBand(features.sqft);
  const key = cellKey(features, scope, propertyKind);
  const cell = table.cells[key];

  if (cell && cell.n >= minSamples) {
    return {
      price: cellPrice(cell),
      cellN: cell.n,
      source: "cell",
      spreadRatio: cellSpread(cell),
    };
  }

  const parentBedStory = matchCells(`${scope}|${band}|${features.bedrooms}|`).filter(([k]) => {
    const parts = k.split("|");
    return parts[4] === String(features.stories) && parts[5] === kind;
  });
  const parentBed = weightedCellMedian(parentBedStory);
  if (parentBed && parentBed.n >= 8) {
    return {
      price: parentBed.price,
      cellN: parentBed.n,
      source: "parent",
      spreadRatio: parentBed.spreadRatio,
    };
  }

  const bandCells = matchCells(`${scope}|${band}|`);
  const bandMed = weightedCellMedian(bandCells);
  if (bandMed && bandMed.n >= 15) {
    return {
      price: bandMed.price,
      cellN: bandMed.n,
      source: "band",
      spreadRatio: bandMed.spreadRatio,
    };
  }

  if (cell) {
    return {
      price: cellPrice(cell),
      cellN: cell.n,
      source: "cell",
      spreadRatio: cellSpread(cell),
    };
  }

  if (bandMed && bandMed.n >= 5) {
    return {
      price: bandMed.price,
      cellN: bandMed.n,
      source: "band",
      spreadRatio: bandMed.spreadRatio,
    };
  }

  return { price: fallback, cellN: 0, source: "fallback", spreadRatio: 0 };
}

function lookupQuality(
  resolved: ReturnType<typeof resolveLookupPrice>,
  regressionAnchor?: number,
): LookupQuality {
  if (resolved.source === "fallback") return "low";

  const agreesWithRegression =
    !regressionAnchor ||
    regressionAnchor <= 0 ||
    Math.abs(resolved.price - regressionAnchor) / regressionAnchor <= 0.22;

  if (
    resolved.source === "cell" &&
    resolved.cellN >= 12 &&
    resolved.spreadRatio < 0.28 &&
    agreesWithRegression
  ) {
    return "high";
  }

  if (
    (resolved.source === "cell" || resolved.source === "parent") &&
    resolved.cellN >= 6 &&
    resolved.spreadRatio < 0.38 &&
    agreesWithRegression
  ) {
    return "medium";
  }

  if (resolved.source === "band" && resolved.cellN >= 25 && resolved.spreadRatio < 0.32) {
    return "medium";
  }

  return "low";
}

function computeLookupWeight(
  features: ModelFeatures,
  resolved: ReturnType<typeof resolveLookupPrice>,
  regressionAnchor?: number,
  scope?: ServiceScope,
): number {
  const userSqft = features.userProvidedSqft ?? false;
  const knownSqft = userSqft || (features.sqft !== 2000 && features.parcelMatched);
  const quality = lookupQuality(resolved, regressionAnchor);

  const blend = lookup().blend;
  const baseByQuality: Record<LookupQuality, number> = {
    high: blend.knownSqft,
    medium: userSqft ? 0.72 : 0.58,
    low: 0.22,
  };

  let weight = knownSqft ? baseByQuality[quality] : baseByQuality[quality] * 0.82;

  if (quality === "high" && resolved.cellN >= 20) {
    weight = Math.min(0.94, weight + 0.04);
  }

  if (regressionAnchor && regressionAnchor > 0 && quality !== "high") {
    const divergence = Math.abs(resolved.price - regressionAnchor) / regressionAnchor;
    if (divergence > 0.18) {
      if (resolved.cellN >= 5 && resolved.source !== "fallback") {
        weight = Math.max(weight, 0.78);
      } else {
        weight *= Math.max(0.15, 1 - divergence * 0.85);
      }
    }
  }

  if (scope === "interior") {
    weight = Math.min(0.96, weight + 0.14);
  } else if (scope === "interior_exterior") {
    weight = Math.min(0.94, weight + 0.05);
  }

  return Math.max(0.08, Math.min(0.96, weight));
}

export function snapToPriceLadder(price: number): number {
  const ladder = lookup().priceLadder;
  return ladder.reduce(
    (best, x) => (Math.abs(x - price) < Math.abs(best - price) ? x : best),
    ladder[0] ?? price,
  );
}

/** Prefer the next rung at or above the model price (quote high). */
export function snapToPriceLadderUp(price: number): number {
  const ladder = lookup().priceLadder ?? [];
  if (!ladder.length) return Math.ceil(price / 5) * 5;
  const sorted = [...ladder].sort((a, b) => a - b);
  const up = sorted.find((x) => x >= price - 0.01);
  return up ?? sorted[sorted.length - 1] ?? price;
}

export function lookupScopedPrice(
  features: ModelFeatures,
  scope: ServiceScope,
  propertyKind: PropertyKind,
  regressionAnchor?: number,
): { price: number; cellN: number; source: LookupSource; lookupWeight: number } {
  const resolved = resolveLookupPrice(features, scope, propertyKind);
  const lookupWeight = computeLookupWeight(features, resolved, regressionAnchor, scope);
  return {
    price: resolved.price,
    cellN: resolved.cellN,
    source: resolved.source,
    lookupWeight,
  };
}

export function lookupExteriorPrice(
  features: ModelFeatures,
  propertyKind: PropertyKind,
  regressionAnchor?: number,
): { price: number; cellN: number; lookupWeight: number } {
  const scoped = lookupScopedPrice(features, "exterior", propertyKind, regressionAnchor);
  return {
    price: scoped.price,
    cellN: scoped.cellN,
    lookupWeight: scoped.lookupWeight,
  };
}

export function lookupBlendConfig() {
  return lookup().blend;
}

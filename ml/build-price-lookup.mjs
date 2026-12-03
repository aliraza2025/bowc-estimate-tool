/**
 * Build price lookup table from enriched customer jobs.
 * Output: data/price-lookup.json
 */
import fs from "node:fs/promises";
import path from "node:path";
import { numberOrNull, parseCsv, pick } from "./lib/csv-utils.mjs";
import { isTrainingInvoice, normalizeTrainingRow } from "./lib/normalize-fields.mjs";

const root = process.cwd();
const inputFile =
  process.argv[2] || path.join(root, "calibration", "customer-jobs-hcp-training-enriched.csv");
const outputFile = path.join(root, "data", "price-lookup.json");

const PRICE_LADDER = [
  50, 60, 70, 80, 90, 100, 125, 141, 150, 175, 190, 200, 215, 220, 225, 230, 235, 245, 250, 260, 265, 275, 280, 294,
  300, 325, 333, 340, 350, 375, 380, 395, 400, 415, 450, 500, 520, 575, 600, 650, 700, 850,
];

function sqftBand(sqft) {
  if (sqft < 1500) return "0-1499";
  if (sqft < 2200) return "1500-2199";
  if (sqft < 3200) return "2200-3199";
  return "3200+";
}

function median(arr) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function pctile(arr, p) {
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
}

/** Drop invoice outliers within a cell (tight 1.0×IQR fence). */
function iqrFilter(amounts) {
  if (amounts.length < 4) return amounts;
  const q1 = pctile(amounts, 25);
  const q3 = pctile(amounts, 75);
  const iqr = q3 - q1;
  if (iqr <= 0) return amounts;
  const lo = q1 - iqr;
  const hi = q3 + iqr;
  const filtered = amounts.filter((a) => a >= lo && a <= hi);
  return filtered.length >= 2 ? filtered : amounts;
}

function cellKey(scope, norm, propertyKind = "house") {
  const baths = Math.min(4, Math.round(norm.bathrooms));
  return `${scope}|${sqftBand(norm.sqft)}|${norm.bedrooms}|${baths}|${norm.stories}|${propertyKind}`;
}

function cellStats(amounts) {
  const filtered = iqrFilter(amounts);
  const med = median(amounts);
  const robust = median(filtered);
  const p25 = pctile(amounts, 25);
  const p75 = pctile(amounts, 75);
  const spreadRatio = med > 0 ? (p75 - p25) / med : 0;
  return {
    median: Math.round(med * 100) / 100,
    robust: Math.round(robust * 100) / 100,
    p25: Math.round(p25 * 100) / 100,
    p75: Math.round(p75 * 100) / 100,
    n: amounts.length,
    spreadRatio: Math.round(spreadRatio * 1000) / 1000,
  };
}

async function loadCorrectionRows() {
  const correctionFile = path.join(root, "calibration", "correction-log.csv");
  try {
    return parseCsv(await fs.readFile(correctionFile, "utf8"));
  } catch {
    return [];
  }
}

function correctionToNorm(row) {
  return normalizeTrainingRow(
    {
      sqft: pick(row, ["sqft"]),
      bedrooms: pick(row, ["bedrooms"]),
      bathrooms: pick(row, ["bathrooms"]),
      stories: pick(row, ["stories"]),
    },
    (r, keys) => pick(r, keys),
  );
}

async function main() {
  const rows = parseCsv(await fs.readFile(inputFile, "utf8"));
  const corrections = await loadCorrectionRows();
  const cells = {};
  let correctionCells = 0;

  for (const row of rows) {
    const scope = pick(row, ["scope"]);
    if (!["exterior", "interior", "interior_exterior"].includes(scope)) continue;
    const amount = numberOrNull(pick(row, ["invoiceamount"]));
    if (!isTrainingInvoice(amount, scope)) continue;

    const norm = normalizeTrainingRow(row, pick);
    const key = cellKey(scope, norm);
    if (!cells[key]) cells[key] = [];
    cells[key].push(amount);
  }

  for (const row of corrections) {
    const scope = pick(row, ["scope"]);
    if (!["exterior", "interior", "interior_exterior"].includes(scope)) continue;
    const amount = numberOrNull(pick(row, ["actualfinalprice"]));
    if (!isTrainingInvoice(amount, scope)) continue;
    const norm = correctionToNorm(row);
    const key = cellKey(scope, norm);
    if (!cells[key]) cells[key] = [];
    cells[key].push(amount, amount, amount);
    correctionCells += 1;
  }

  const lookup = {};
  for (const [key, amounts] of Object.entries(cells)) {
    lookup[key] = cellStats(amounts);
  }

  const scopeFallback = {};
  for (const scope of ["exterior", "interior", "interior_exterior"]) {
    const amounts = rows
      .filter((r) => pick(r, ["scope"]) === scope)
      .map((r) => numberOrNull(pick(r, ["invoiceamount"])))
      .filter((a) => isTrainingInvoice(a, scope));
    scopeFallback[scope] = Math.round(median(amounts) * 100) / 100;
  }

  const artifact = {
    generatedAt: new Date().toISOString(),
    sourceFile: path.basename(inputFile),
    trainingRows: rows.length,
    correctionRows: correctionCells,
    cellCount: Object.keys(lookup).length,
    priceLadder: PRICE_LADDER,
    scopeFallback,
    cells: lookup,
    blend: {
      knownSqft: 0.9,
      defaultSqft: 0.75,
      minCellSamples: 3,
    },
  };

  await fs.writeFile(outputFile, `${JSON.stringify(artifact, null, 2)}\n`);
  console.log(`Price lookup → ${outputFile}`);
  console.log(`  Cells: ${artifact.cellCount}`);
  if (correctionCells) console.log(`  Correction rows merged: ${correctionCells}`);
  console.log(
    `  Fallbacks: ext $${scopeFallback.exterior}, int $${scopeFallback.interior}, both $${scopeFallback.interior_exterior}`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});

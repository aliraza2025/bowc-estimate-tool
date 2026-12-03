import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { numberOrNull, parseCsv, pick } from "./lib/csv-utils.mjs";

const root = process.cwd();
const { predictEstimate } = await import(pathToFileURL(path.join(root, "src/lib/predictor.ts")).href);
const rows = parseCsv(fs.readFileSync(path.join(root, "calibration/customer-jobs-hcp-training-enriched.csv"), "utf8"));
const misses = [];

for (const row of rows) {
  const actual = numberOrNull(pick(row, ["invoiceamount"]));
  if (!actual || actual < 250 || actual > 500) continue;
  if (pick(row, ["scope"]) !== "exterior") continue;
  const sqft = numberOrNull(pick(row, ["sqft"])) ?? 2000;
  const beds = numberOrNull(pick(row, ["bedrooms"])) ?? 3;
  if (sqft < 800 || sqft > 4000 || sqft / beds > 1000) continue;
  const pred = predictEstimate({
    property: {
      sqft,
      stories: numberOrNull(pick(row, ["stories"])) ?? 2,
      bedrooms: beds,
      bathrooms: numberOrNull(pick(row, ["bathrooms"])) ?? 2,
    },
    leadSource: "inbound",
    scope: "exterior",
    userProvidedSqft: true,
    serviceAddress: pick(row, ["address", "serviceaddress", "street"]),
  }).price.recommended;
  const ape = Math.abs(pred - actual) / actual;
  if (ape > 0.1) misses.push({ actual, pred, sqft, beds, ape });
}

misses.sort((a, b) => b.ape - a.ape);
const buckets = { under: 0, over: 0 };
for (const m of misses) {
  if (m.pred < m.actual) buckets.under++;
  else buckets.over++;
}
console.log(`ext 250-500 CSR misses: ${misses.length} (of ~612)`);
console.log("under-predict", buckets.under, "over-predict", buckets.over);
console.log("top misses", misses.slice(0, 12));

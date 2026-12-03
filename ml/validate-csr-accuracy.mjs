/**
 * CSR-path accuracy: manual sqft + beds/baths/stories (skip-address flow).
 *
 * Usage: npx tsx ml/validate-csr-accuracy.mjs
 */
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { numberOrNull, parseCsv, pick } from "./lib/csv-utils.mjs";

const root = process.cwd();
const jobsFile = path.join(root, "calibration", "customer-jobs-hcp-training-enriched.csv");

function metrics(items) {
  if (!items.length) return null;
  const abs = items.map((i) => Math.abs(i.pred - i.actual));
  const pct = items.map((i) => (Math.abs(i.pred - i.actual) / i.actual) * 100);
  return {
    n: items.length,
    mae: abs.reduce((a, b) => a + b, 0) / abs.length,
    mape: pct.reduce((a, b) => a + b, 0) / pct.length,
    within10: (pct.filter((p) => p <= 10).length / pct.length) * 100,
    within25: (pct.filter((p) => p <= 25).length / pct.length) * 100,
  };
}

function inferLeadSource(raw) {
  const s = (raw ?? "inbound").toLowerCase();
  if (s.includes("angi")) return "angi";
  if (s.includes("lsa")) return "lsa";
  return "inbound";
}

function plausibleSqft(sqft, bedrooms) {
  return sqft > 2000 && sqft <= 4000 && sqft / Math.max(1, bedrooms) <= 1000;
}

async function main() {
  const { predictEstimate } = await import(pathToFileURL(path.join(root, "src/lib/predictor.ts")).href);
  const rows = parseCsv(await fs.readFile(jobsFile, "utf8"));
  const csr = [];
  const repeat = [];

  for (const row of rows) {
    const actual = numberOrNull(pick(row, ["invoiceamount"]));
    if (!actual || actual < 100) continue;
    const sqft = numberOrNull(pick(row, ["sqft"])) ?? 2000;
    const bedrooms = numberOrNull(pick(row, ["bedrooms"])) ?? 3;
    if (!plausibleSqft(sqft, bedrooms)) continue;
    const scope = pick(row, ["scope"]);
    const bathrooms = numberOrNull(pick(row, ["bathrooms"])) ?? 2;
    const stories = numberOrNull(pick(row, ["stories"])) ?? 2;
    const address = pick(row, ["address", "serviceaddress", "street"]);

    const pred = predictEstimate({
      property: { sqft, stories, bedrooms, bathrooms, propertyType: "Single Family" },
      leadSource: inferLeadSource(pick(row, ["leadsource"])),
      scope,
      propertyKind: "house",
      userProvidedSqft: true,
      serviceAddress: address,
    }).price.recommended;

    const item = { actual, pred, scope };
    csr.push(item);
    if (address) repeat.push({ ...item, address });
  }

  const bands = [
    ["CSR manual sqft (plausible)", csr],
    ["Ext $250–500 CSR", csr.filter((i) => i.scope === "exterior" && i.actual >= 250 && i.actual <= 500)],
    ["Both $250–500 CSR", csr.filter((i) => i.scope === "interior_exterior" && i.actual >= 250 && i.actual <= 500)],
    ["Int $100–350 CSR", csr.filter((i) => i.scope === "interior" && i.actual >= 100 && i.actual <= 350)],
  ];

  console.log("CSR-PATH ACCURACY (manual sqft, plausible parcel sizes)\n");
  for (const [label, items] of bands) {
    const m = metrics(items);
    if (!m) continue;
    console.log(
      `${label}: n=${m.n} MAE=$${m.mae.toFixed(2)} MAPE=${m.mape.toFixed(1)}% within±10%=${m.within10.toFixed(1)}% within±25%=${m.within25.toFixed(1)}%`,
    );
  }

  const sample = predictEstimate({
    property: { sqft: 2200, stories: 2, bedrooms: 4, bathrooms: 3, propertyType: "Single Family" },
    leadSource: "inbound",
    scope: "exterior",
    userProvidedSqft: true,
  });
  console.log(`\nSample 2200/4/3 ext: $${sample.price.recommended} (confidence ${sample.confidenceScore}%)`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});

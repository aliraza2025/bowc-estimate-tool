/**
 * Validate cost-first exterior regression on HCP jobs ($250–500 sweet spot + all exterior).
 */
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { numberOrNull, parseCsv, pick } from "./lib/csv-utils.mjs";

const root = process.cwd();
const jobsFile = path.join(root, "calibration", "hcp-completed-jobs.csv");

function mae(items) {
  if (!items.length) return 0;
  return items.reduce((s, i) => s + Math.abs(i.err), 0) / items.length;
}

function mape(items) {
  if (!items.length) return 0;
  return items.reduce((s, i) => s + (Math.abs(i.err) / i.actual) * 100, 0) / items.length;
}

async function main() {
  const { predictEstimate } = await import(
    pathToFileURL(path.join(root, "src/lib/predictor.ts")).href
  );

  const rows = parseCsv(await fs.readFile(jobsFile, "utf8"));
  const exterior = rows.filter((r) => pick(r, ["scope"]) === "exterior");

  const all = [];
  const sweet = [];

  for (const row of exterior) {
    const actual = numberOrNull(pick(row, ["invoiceamount"]));
    if (!actual) continue;

    const result = predictEstimate({
      property: {
        sqft: numberOrNull(pick(row, ["sqft"])) ?? 2000,
        stories: numberOrNull(pick(row, ["stories"])) ?? 2,
        bedrooms: numberOrNull(pick(row, ["bedrooms"])) ?? 3,
        bathrooms: numberOrNull(pick(row, ["bathrooms"])) ?? 2,
        propertyType: "Single Family",
      },
      leadSource: pick(row, ["leadsource"]) || "inbound",
      scope: "exterior",
      parcelFound: pick(row, ["parcelfound"]) === "true",
    });

    const pred = result.price.recommended;
    const item = { actual, pred, err: pred - actual };
    all.push(item);
    if (actual >= 250 && actual < 500) sweet.push(item);
  }

  console.log("COST-FIRST EXTERIOR VALIDATION\n");
  console.log(`All exterior jobs (n=${all.length})`);
  console.log(`  MAE: $${mae(all).toFixed(2)}`);
  console.log(`  MAPE: ${mape(all).toFixed(1)}%`);
  console.log(`  Within ±10%: ${((all.filter((i) => Math.abs(i.err) / i.actual <= 0.1).length / all.length) * 100).toFixed(1)}%`);

  console.log(`\nSweet spot $250–500 (n=${sweet.length})`);
  console.log(`  MAE: $${mae(sweet).toFixed(2)}`);
  console.log(`  MAPE: ${mape(sweet).toFixed(1)}%`);
  console.log(`  Within ±10%: ${((sweet.filter((i) => Math.abs(i.err) / i.actual <= 0.1).length / sweet.length) * 100).toFixed(1)}%`);

  const ieSample = exterior.slice(0, 5);
  console.log("\nI&E derived (exterior × 1.4) sample:");
  for (const row of ieSample) {
    const ext = predictEstimate({
      property: {
        sqft: numberOrNull(pick(row, ["sqft"])) ?? 2000,
        stories: 2,
        bedrooms: 3,
        bathrooms: 2,
      },
      leadSource: "inbound",
      scope: "exterior",
    });
    const ie = predictEstimate({
      property: ext.property,
      leadSource: "inbound",
      scope: "interior_exterior",
    });
    console.log(
      `  ext $${ext.price.recommended.toFixed(0)} → I&E $${ie.price.recommended.toFixed(0)} (actual ext $${pick(row, ["invoiceamount"])})`,
    );
  }

  const report = {
    generatedAt: new Date().toISOString(),
    exteriorAll: { n: all.length, mae: mae(all), mape: mape(all) },
    exteriorSweetSpot: { n: sweet.length, mae: mae(sweet), mape: mape(sweet) },
  };
  await fs.writeFile(path.join(root, "data", "cost-validation-report.json"), JSON.stringify(report, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});

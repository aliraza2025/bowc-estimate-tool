/**
 * Monte Carlo simulation — random job samples with replacement.
 * Usage: npx tsx ml/simulate-accuracy.mjs [rounds=2000] [sampleSize=500]
 */
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { numberOrNull, parseCsv, pick } from "./lib/csv-utils.mjs";

const root = process.cwd();
const rounds = Number(process.argv[2] ?? 2000);
const sampleSize = Number(process.argv[3] ?? 500);

function avg(a) {
  return a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0;
}

async function main() {
  const predictorPath = pathToFileURL(path.join(root, "src/lib/predictor.ts")).href;
  const { predictEstimate } = await import(predictorPath);
  const hoa = JSON.parse(await fs.readFile(path.join(root, "data/hoa-calibration.json"), "utf8"));
  const rows = parseCsv(await fs.readFile(path.join(root, "calibration/hcp-completed-jobs.csv"), "utf8"))
    .map((row) => ({
      actual: numberOrNull(pick(row, ["invoiceamount"])),
      sqft: numberOrNull(pick(row, ["sqft"])) ?? 2000,
      stories: numberOrNull(pick(row, ["stories"])) ?? 2,
      scope: pick(row, ["scope"]),
      parcelFound: pick(row, ["parcelfound"]) === "true",
    }))
    .filter((r) => r.actual && r.actual > 0);

  const simMaes = [];
  const simMapes = [];
  const simW10 = [];

  for (let i = 0; i < rounds; i++) {
    let mae = 0;
    let mape = 0;
    let w10 = 0;
    for (let j = 0; j < sampleSize; j++) {
      const row = rows[Math.floor(Math.random() * rows.length)];
      const pred = predictEstimate({
        property: {
          sqft: row.sqft,
          stories: row.stories,
          bedrooms: 3,
          bathrooms: 2,
          propertyType: "Single Family",
        },
        leadSource: "inbound",
        scope: row.scope,
        propertyKind: "house",
        parcelFound: row.parcelFound,
      }).price.recommended;
      const err = Math.abs(pred - row.actual);
      mae += err;
      mape += (err / row.actual) * 100;
      if (err / row.actual <= 0.1) w10 += 1;
    }
    simMaes.push(mae / sampleSize);
    simMapes.push(mape / sampleSize);
    simW10.push((w10 / sampleSize) * 100);
  }

  simMaes.sort((a, b) => a - b);
  simMapes.sort((a, b) => a - b);
  simW10.sort((a, b) => a - b);

  const pct = (arr, p) => arr[Math.floor((p / 100) * arr.length)];

  const hoaErrors = hoa.townhomeUnits.map((u) => {
    const pred = predictEstimate({
      property: {
        sqft: u.sqft,
        stories: 2,
        bedrooms: u.bedrooms,
        bathrooms: u.bathrooms,
        propertyType: "Townhome",
      },
      leadSource: "inbound",
      scope: "interior_exterior",
      propertyKind: "townhome",
      parcelFound: true,
    });
    return Math.abs(pred.price.recommended - u.price);
  });

  const report = {
    generatedAt: new Date().toISOString(),
    monteCarlo: {
      rounds,
      sampleSizePerRound: sampleSize,
      mae: { p5: pct(simMaes, 5), median: pct(simMaes, 50), p95: pct(simMaes, 95), mean: avg(simMaes) },
      mape: { p5: pct(simMapes, 5), median: pct(simMapes, 50), p95: pct(simMapes, 95), mean: avg(simMapes) },
      within10pct: { p5: pct(simW10, 5), median: pct(simW10, 50), p95: pct(simW10, 95) },
    },
    hoaTownhome: {
      units: hoa.townhomeUnits.length,
      mae: avg(hoaErrors),
      within10pct: (hoaErrors.filter((e) => e / 280 <= 0.1).length / hoaErrors.length) * 100,
    },
  };

  const out = path.join(root, "data", "simulation-report.json");
  await fs.writeFile(out, JSON.stringify(report, null, 2));

  console.log(`Monte Carlo: ${rounds} rounds × ${sampleSize} jobs`);
  console.log(`  MAE  p5/median/p95: $${report.monteCarlo.mae.p5.toFixed(2)} / $${report.monteCarlo.mae.median.toFixed(2)} / $${report.monteCarlo.mae.p95.toFixed(2)}`);
  console.log(`  MAPE p5/median/p95: ${report.monteCarlo.mape.p5.toFixed(1)}% / ${report.monteCarlo.mape.median.toFixed(1)}% / ${report.monteCarlo.mape.p95.toFixed(1)}%`);
  console.log(`  ±10% hit rate median: ${report.monteCarlo.within10pct.median.toFixed(1)}%`);
  console.log(`HOA townhome MAE: $${report.hoaTownhome.mae.toFixed(2)} (${report.hoaTownhome.units} units)`);
  console.log(`Saved → ${out}`);
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});

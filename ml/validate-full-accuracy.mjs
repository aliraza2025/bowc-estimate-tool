/**
 * Full accuracy validation against HCP jobs + HOA known units.
 * Uses the live TypeScript predictor via dynamic import.
 *
 * Usage:
 *   node ml/validate-full-accuracy.mjs [--bootstrap=500] [--calibrate]
 */
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { numberOrNull, parseCsv, pick } from "./lib/csv-utils.mjs";

const root = process.cwd();
const jobsFile = path.join(root, "calibration", "hcp-completed-jobs.csv");
const hoaFile = path.join(root, "data", "hoa-calibration.json");
const bootstrapN = Number(process.argv.find((a) => a.startsWith("--bootstrap="))?.split("=")[1] ?? 500);

function median(arr) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function avg(arr) {
  return arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0;
}

function pctile(arr, p) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const idx = Math.min(s.length - 1, Math.floor((p / 100) * s.length));
  return s[idx];
}

function metrics(items, actualKey = "actual", predKey = "pred") {
  if (!items.length) return null;
  const errs = items.map((i) => i[predKey] - i[actualKey]);
  const abs = errs.map(Math.abs);
  const pct = items.map((i) => (Math.abs(i[predKey] - i[actualKey]) / i[actualKey]) * 100);
  const within10 = pct.filter((p) => p <= 10).length / pct.length;
  const within25 = pct.filter((p) => p <= 25).length / pct.length;
  return {
    n: items.length,
    mae: avg(abs),
    mape: avg(pct),
    medianApe: median(pct),
    rmse: Math.sqrt(avg(errs.map((e) => e * e))),
    bias: avg(errs),
    within10pct: within10 * 100,
    within25pct: within25 * 100,
    p90Ape: pctile(pct, 90),
  };
}

function bootstrapMae(items, n = 500) {
  if (!items.length) return { low: 0, mid: 0, high: 0 };
  const maes = [];
  for (let b = 0; b < n; b++) {
    let sum = 0;
    for (let i = 0; i < items.length; i++) {
      const j = Math.floor(Math.random() * items.length);
      sum += Math.abs(items[j].pred - items[j].actual);
    }
    maes.push(sum / items.length);
  }
  maes.sort((a, b) => a - b);
  return {
    low: maes[Math.floor(n * 0.05)],
    mid: maes[Math.floor(n * 0.5)],
    high: maes[Math.floor(n * 0.95)],
  };
}

function inferLeadSource(raw) {
  const s = (raw ?? "inbound").toLowerCase();
  if (s.includes("angi")) return "angi";
  if (s.includes("lsa")) return "lsa";
  if (s.includes("referral")) return "referral";
  return "inbound";
}

function jobToPredictInput(row, predictEstimate) {
  const sqft = numberOrNull(pick(row, ["sqft"])) ?? 2000;
  const bedrooms = numberOrNull(pick(row, ["bedrooms"])) ?? 3;
  const bathrooms = numberOrNull(pick(row, ["bathrooms"])) ?? 2;
  const stories = numberOrNull(pick(row, ["stories"])) ?? 2;
  const scope = pick(row, ["scope"]);
  const leadSource = inferLeadSource(pick(row, ["leadsource"]));
  const parcelFound = pick(row, ["parcelfound"]) === "true";
  const actualPrice = numberOrNull(pick(row, ["invoiceamount"]));
  const actualHours = numberOrNull(pick(row, ["durationhours"]));

  const result = predictEstimate({
    property: {
      sqft,
      stories: Math.max(1, Math.min(3, Math.round(stories))),
      bedrooms,
      bathrooms,
      propertyType: "Single Family",
    },
    leadSource,
    scope,
    propertyKind: "house",
    parcelFound,
    confidencePenalty: parcelFound ? 0 : 0.2,
  });

  return {
    jobId: pick(row, ["jobid"]),
    actualPrice,
    actualHours,
    predPrice: result.price.recommended,
    predHours: result.duration.hours,
    scope,
    leadSource,
    parcelFound,
    sqft,
    stories,
    surfaces: result.windows.totalSurfaces,
    panes: result.windows.panes,
  };
}

async function loadPredictor() {
  const predictorPath = pathToFileURL(path.join(root, "src/lib/predictor.ts")).href;
  const rulesPath = pathToFileURL(path.join(root, "src/lib/rules-estimator.ts")).href;
  const { predictEstimate } = await import(predictorPath);
  const { rulesBasedQuote } = await import(rulesPath);
  return { predictEstimate, rulesBasedQuote };
}

async function validateHcp(predictEstimate) {
  const raw = await fs.readFile(jobsFile, "utf8");
  const rows = parseCsv(raw);
  const results = [];
  for (const row of rows) {
    const r = jobToPredictInput(row, predictEstimate);
    if (r.actualPrice && r.actualPrice > 0) results.push(r);
  }
  return results;
}

async function validateHoa(predictEstimate) {
  const hoa = JSON.parse(await fs.readFile(hoaFile, "utf8"));
  const results = [];
  for (const unit of hoa.townhomeUnits) {
    const result = predictEstimate({
      property: {
        sqft: unit.sqft,
        stories: 2,
        bedrooms: unit.bedrooms,
        bathrooms: unit.bathrooms,
        propertyType: "Townhome",
      },
      leadSource: "inbound",
      scope: "interior_exterior",
      propertyKind: "townhome",
      parcelFound: true,
    });
    results.push({
      address: unit.address,
      actualPrice: unit.price,
      predPrice: result.price.recommended,
      actualPanes: unit.totalPanes,
      predPanes: result.windows.totalSurfaces,
      actualHours: null,
      predHours: result.duration.hours,
      panes: result.windows.panes,
    });
  }
  return results;
}

function segmentReport(all, label, filterFn) {
  const subset = all.filter(filterFn);
  const priceItems = subset.map((r) => ({ actual: r.actualPrice, pred: r.predPrice }));
  const m = metrics(priceItems);
  if (!m) return null;
  return { label, ...m };
}

function formatMetrics(m) {
  if (!m) return "  (no data)";
  return [
    `  n=${m.n}  MAE=$${m.mae.toFixed(2)}  MAPE=${m.mape.toFixed(1)}%  medAPE=${m.medianApe.toFixed(1)}%`,
    `  within±10%: ${m.within10pct.toFixed(1)}%  within±25%: ${m.within25pct.toFixed(1)}%  bias=$${m.bias.toFixed(2)}`,
  ].join("\n");
}

async function main() {
  const { predictEstimate, rulesBasedQuote } = await loadPredictor();
  console.log("Loading HCP jobs + HOA units…\n");

  const hcp = await validateHcp(predictEstimate);
  const hoa = await validateHoa(predictEstimate);

  const ext = hcp.filter((r) => r.scope === "exterior");
  const ie = hcp.filter((r) => r.scope === "interior_exterior");
  const withParcel = hcp.filter((r) => r.parcelFound);
  const noParcel = hcp.filter((r) => !r.parcelFound);
  const withHours = hcp.filter((r) => r.actualHours && r.actualHours > 0);

  console.log("═".repeat(60));
  console.log("HCP FULL DATASET — live predictor (house default)");
  console.log("═".repeat(60));
  console.log("\nALL JOBS:");
  console.log(formatMetrics(metrics(hcp.map((r) => ({ actual: r.actualPrice, pred: r.predPrice })))));
  console.log("\nBy scope:");
  console.log("  exterior:", formatMetrics(metrics(ext.map((r) => ({ actual: r.actualPrice, pred: r.predPrice })))));
  console.log("  interior_exterior:", formatMetrics(metrics(ie.map((r) => ({ actual: r.actualPrice, pred: r.predPrice })))));

  console.log("\nBy parcel match:");
  console.log("  parcel found:", formatMetrics(metrics(withParcel.map((r) => ({ actual: r.actualPrice, pred: r.predPrice })))));
  console.log("  no parcel (defaults):", formatMetrics(metrics(noParcel.map((r) => ({ actual: r.actualPrice, pred: r.predPrice })))));

  const hourMetrics = metrics(
    withHours.map((r) => ({ actual: r.actualHours, pred: r.predHours })),
    "actual",
    "pred",
  );
  console.log("\nLABOR HOURS:");
  console.log(formatMetrics(hourMetrics));

  console.log("\nBootstrap MAE (500 resamples):");
  const bootAll = bootstrapMae(hcp.map((r) => ({ actual: r.actualPrice, pred: r.predPrice })), bootstrapN);
  console.log(`  Price MAE 5th–95th: $${bootAll.low.toFixed(2)} – $${bootAll.high.toFixed(2)} (median $${bootAll.mid.toFixed(2)})`);

  console.log("\n" + "═".repeat(60));
  console.log("HOA TOWNHOME UNITS (known I&E prices)");
  console.log("═".repeat(60));
  const hoaPrice = metrics(hoa.map((r) => ({ actual: r.actualPrice, pred: r.predPrice })));
  console.log(formatMetrics(hoaPrice));
  const paneErr = hoa.map((r) => Math.abs(r.predPanes - r.actualPanes));
  console.log(`  Pane count MAE: ${avg(paneErr).toFixed(1)} panes (median ${median(paneErr).toFixed(0)})`);

  console.log("\nSample HOA errors:");
  for (const r of hoa.slice(0, 8)) {
    const err = r.predPrice - r.actualPrice;
    console.log(
      `  ${r.address.split(",")[0]}: actual $${r.actualPrice} → pred $${r.predPrice.toFixed(2)} (${err >= 0 ? "+" : ""}${err.toFixed(2)}) panes ${r.actualPanes}→${r.predPanes}`,
    );
  }

  // Grid search: tune house blend weights on parcel-found jobs only
  console.log("\n" + "═".repeat(60));
  console.log("CALIBRATION GRID — parcel-matched jobs only");
  console.log("═".repeat(60));

  const parcelJobs = withParcel.filter((r) => r.actualPrice);
  let best = { mae: Infinity, weights: null };
  for (let lw = 0.15; lw <= 0.45; lw += 0.05) {
    for (let sw = 0.25; sw <= 0.55; sw += 0.05) {
      const bw = 1 - lw - sw;
      if (bw < 0.1) continue;
      let mae = 0;
      for (const r of parcelJobs) {
        const q = rulesBasedQuote({
          sqft: r.sqft,
          stories: r.stories,
          scope: r.scope,
          leadSource: r.leadSource,
          propertyKind: "house",
        });
        const tuned =
          q.lineItemPrice * lw + q.surfacePrice * sw + q.hcpScaledPrice * bw;
        mae += Math.abs(tuned - r.actualPrice);
      }
      mae /= parcelJobs.length;
      if (mae < best.mae) best = { mae, weights: { line: lw, surface: sw, bench: bw } };
    }
  }
  console.log(`Best house blend on ${parcelJobs.length} parcel jobs: line=${best.weights.line} surface=${best.weights.surface} bench=${best.weights.bench.toFixed(2)}`);
  console.log(`  MAE: $${best.mae.toFixed(2)} (current default line=0.25 surface=0.45 bench=0.30)`);

  // Write report JSON
  const report = {
    generatedAt: new Date().toISOString(),
    bootstrapSamples: bootstrapN,
    hcp: {
      total: hcp.length,
      all: metrics(hcp.map((r) => ({ actual: r.actualPrice, pred: r.predPrice }))),
      exterior: metrics(ext.map((r) => ({ actual: r.actualPrice, pred: r.predPrice }))),
      interior_exterior: metrics(ie.map((r) => ({ actual: r.actualPrice, pred: r.predPrice }))),
      parcelFound: metrics(withParcel.map((r) => ({ actual: r.actualPrice, pred: r.predPrice }))),
      noParcel: metrics(noParcel.map((r) => ({ actual: r.actualPrice, pred: r.predPrice }))),
      hours: hourMetrics,
      bootstrapMae: bootAll,
    },
    hoa: {
      units: hoa.length,
      price: hoaPrice,
      paneMae: avg(paneErr),
      samples: hoa,
    },
    calibration: {
      bestHouseBlendParcelJobs: best,
    },
  };

  const outPath = path.join(root, "data", "accuracy-report.json");
  await fs.writeFile(outPath, JSON.stringify(report, null, 2));
  console.log(`\nReport saved: ${outPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});

/**
 * Price accuracy validation on cleaned customer window jobs.
 *
 * Usage:
 *   node ml/validate-customer-jobs.mjs [jobs-csv] [--bootstrap=500]
 */
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { numberOrNull, parseCsv, pick } from "./lib/csv-utils.mjs";

const root = process.cwd();
const args = process.argv.slice(2);
const jobsFile =
  args.find((a) => !a.startsWith("--")) ||
  path.join(root, "calibration", "customer-jobs-hcp-training-enriched.csv");
const bootstrapN = Number(args.find((a) => a.startsWith("--bootstrap="))?.split("=")[1] ?? 500);
const customerCalFile = path.join(root, "data", "customer-calibration.json");
const customerArtifactsFile = path.join(root, "data", "customer-model-artifacts.json");
const rulesFile = path.join(root, "data", "rules.json");
const reportFile = path.join(root, "data", "customer-accuracy-report.json");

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
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
}

function metrics(items, actualKey = "actual", predKey = "pred") {
  if (!items.length) return null;
  const errs = items.map((i) => i[predKey] - i[actualKey]);
  const abs = errs.map(Math.abs);
  const pct = items.map((i) => (Math.abs(i[predKey] - i[actualKey]) / i[actualKey]) * 100);
  return {
    n: items.length,
    mae: avg(abs),
    mape: avg(pct),
    medianApe: median(pct),
    rmse: Math.sqrt(avg(errs.map((e) => e * e))),
    bias: avg(errs),
    within10pct: (pct.filter((p) => p <= 10).length / pct.length) * 100,
    within25pct: (pct.filter((p) => p <= 25).length / pct.length) * 100,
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

function estimateSurfaces(sqft, stories, rules) {
  let base = 42;
  for (const band of rules.sqftBands) {
    if (sqft >= band.min && (band.max == null || sqft <= band.max)) {
      base = band.basePanes;
      break;
    }
  }
  const mult = rules.storyMultipliers[String(Math.min(3, stories))] ?? 1.12;
  return Math.round(base * mult);
}

function rulesPredict(sqft, stories, scope, cal, rules) {
  const key = scope === "exterior" ? "exterior" : scope === "interior" ? "interior" : "interior_exterior";
  const surfaces = estimateSurfaces(sqft, stories, rules);
  const pps = cal.derived.pricePerSurface[key] ?? cal.derived.pricePerSurface.interior_exterior;
  const benchKey = scope === "exterior" ? "exteriorOnlyAvg" : scope === "interior" ? "exteriorOnlyAvg" : "interiorExteriorAvg";
  const bench = scope === "interior" ? Math.round(cal.benchmarks.exteriorOnlyAvg * 0.4) : cal.benchmarks[benchKey];
  const medianSurfaces = cal.derived.medianSurfaces || 47;
  const surfacePrice = surfaces * pps;
  const scaledBench = bench * (surfaces / medianSurfaces);
  return Math.round((surfacePrice * 0.55 + scaledBench * 0.45) * 100) / 100;
}

function mlPredict(row, model) {
  let pred = model.intercept;
  for (const [k, w] of Object.entries(model.coefficients)) pred += w * row[k];
  return pred;
}

function inferLeadSource(raw) {
  const s = (raw ?? "inbound").toLowerCase();
  if (s.includes("angi")) return "angi";
  if (s.includes("lsa")) return "lsa";
  if (s.includes("referral")) return "referral";
  return "inbound";
}

function toFeatureRow(row) {
  const sqft = numberOrNull(pick(row, ["sqft"])) ?? 2000;
  const bedrooms = numberOrNull(pick(row, ["bedrooms"])) ?? 3;
  const bathrooms = numberOrNull(pick(row, ["bathrooms"])) ?? 2;
  const stories = numberOrNull(pick(row, ["stories"])) ?? 2;
  const scope = pick(row, ["scope"]);
  const lead = inferLeadSource(pick(row, ["leadsource"]));
  return {
    sqft,
    bedrooms,
    bathrooms,
    stories: Math.max(1, Math.min(3, Math.round(stories))),
    lead_angi: lead === "angi" ? 1 : 0,
    lead_lsa: lead === "lsa" ? 1 : 0,
    scope_interior_exterior: scope.includes("interior") ? 1 : 0,
    actualPrice: numberOrNull(pick(row, ["invoiceamount"])),
    actualHours: numberOrNull(pick(row, ["durationhours"])),
    scope,
    leadSource: lead,
    parcelFound: pick(row, ["parcelfound"]) === "true",
    jobId: pick(row, ["jobid"]),
    jobType: pick(row, ["jobtype"]),
    address: pick(row, ["address", "serviceaddress", "street"]),
  };
}

function formatMetrics(m) {
  if (!m) return "  (no data)";
  return [
    `  n=${m.n}  MAE=$${m.mae.toFixed(2)}  MAPE=${m.mape.toFixed(1)}%  medAPE=${m.medianApe.toFixed(1)}%`,
    `  within±10%: ${m.within10pct.toFixed(1)}%  within±25%: ${m.within25pct.toFixed(1)}%  bias=$${m.bias.toFixed(2)}  RMSE=$${m.rmse.toFixed(2)}`,
  ].join("\n");
}

async function loadPredictor() {
  const predictorPath = pathToFileURL(path.join(root, "src/lib/predictor.ts")).href;
  const { predictEstimate } = await import(predictorPath);
  return predictEstimate;
}

async function main() {
  const [jobsRaw, customerCal, customerArtifacts, rules, predictEstimate] = await Promise.all([
    fs.readFile(jobsFile, "utf8"),
    fs.readFile(customerCalFile, "utf8").then(JSON.parse),
    fs.readFile(customerArtifactsFile, "utf8").then(JSON.parse),
    fs.readFile(rulesFile, "utf8").then(JSON.parse),
    loadPredictor(),
  ]);

  const rows = parseCsv(jobsRaw).map(toFeatureRow).filter((r) => r.actualPrice && r.actualPrice >= 50);
  const blend = customerArtifacts.trainingRows >= 25 ? 0.35 : customerArtifacts.trainingRows >= 8 ? 0.2 : 0;

  const live = [];
  const customerHybrid = [];
  const benchmarkOnly = [];

  for (const r of rows) {
    const liveResult = predictEstimate({
      property: {
        sqft: r.sqft,
        stories: r.stories,
        bedrooms: r.bedrooms,
        bathrooms: r.bathrooms,
        propertyType: "Single Family",
      },
      leadSource: r.leadSource,
      scope: r.scope,
      propertyKind: "house",
      parcelFound: r.parcelFound,
      confidencePenalty: r.parcelFound ? 0 : 0.2,
      serviceAddress: r.address,
    });

    const rulesPrice = rulesPredict(r.sqft, r.stories, r.scope, customerCal, rules);
    let mlPrice = mlPredict(r, customerArtifacts.priceModel);
    mlPrice = Math.max(rulesPrice * 0.5, Math.min(rulesPrice * 1.8, mlPrice));
    const hybrid = Math.round((rulesPrice * (1 - blend) + mlPrice * blend) * 100) / 100;

    const bench =
      r.scope === "exterior"
        ? customerCal.benchmarks.exteriorOnlyAvg
        : r.scope === "interior"
          ? Math.round(customerCal.benchmarks.exteriorOnlyAvg * 0.4)
          : customerCal.benchmarks.interiorExteriorAvg;

    const surfaces = estimateSurfaces(r.sqft, r.stories, rules);
    const hourScope = r.scope === "interior" ? "interior_exterior" : r.scope;
    const predHours = 0.75 + surfaces * (customerCal.derived.hoursPerSurface[hourScope] ?? 0.08);

    live.push({ ...r, pred: liveResult.price.recommended, predHours });
    customerHybrid.push({ ...r, pred: hybrid, rules: rulesPrice, ml: mlPrice });
    benchmarkOnly.push({ ...r, pred: bench });
  }

  const scopes = ["exterior", "interior", "interior_exterior"];
  const byScopeLive = Object.fromEntries(scopes.map((s) => [s, live.filter((r) => r.scope === s)]));
  const byScopeHybrid = Object.fromEntries(scopes.map((s) => [s, customerHybrid.filter((r) => r.scope === s)]));

  const withParcel = live.filter((r) => r.parcelFound);
  const noParcel = live.filter((r) => !r.parcelFound);
  const withHours = live.filter((r) => r.actualHours && r.actualHours > 0);

  console.log("═".repeat(64));
  console.log("CUSTOMER WINDOW JOBS — PRICE ACCURACY");
  console.log("═".repeat(64));
  console.log(`Source: ${jobsFile}`);
  console.log(`Jobs validated: ${rows.length}`);
  console.log(`Parcel enriched: ${withParcel.length} (${((withParcel.length / rows.length) * 100).toFixed(1)}%)`);
  console.log(`Customer calibration: ${customerCal.summary.windowJobCount} window jobs\n`);

  console.log("LIVE ESTIMATE TOOL (global calibration + predictor)");
  console.log("─".repeat(64));
  console.log("ALL:");
  console.log(formatMetrics(metrics(live.map((r) => ({ actual: r.actualPrice, pred: r.pred })))));
  for (const s of scopes) {
    const items = byScopeLive[s];
    if (!items.length) continue;
    console.log(`\n${s}:`);
    console.log(formatMetrics(metrics(items.map((r) => ({ actual: r.actualPrice, pred: r.pred })))));
  }
  console.log("\nBy parcel:");
  console.log("  enriched:", formatMetrics(metrics(withParcel.map((r) => ({ actual: r.actualPrice, pred: r.pred })))));
  console.log("  default sqft:", formatMetrics(metrics(noParcel.map((r) => ({ actual: r.actualPrice, pred: r.pred })))));

  console.log("\n" + "═".repeat(64));
  console.log("CUSTOMER-CALIBRATED MODEL (rules + ML from this export)");
  console.log("─".repeat(64));
  console.log(`ML blend weight: ${Math.round(blend * 100)}%`);
  console.log("ALL:");
  console.log(formatMetrics(metrics(customerHybrid.map((r) => ({ actual: r.actualPrice, pred: r.pred })))));
  for (const s of scopes) {
    const items = byScopeHybrid[s];
    if (!items.length) continue;
    console.log(`\n${s}:`);
    console.log(formatMetrics(metrics(items.map((r) => ({ actual: r.actualPrice, pred: r.pred })))));
  }

  console.log("\nScope median benchmark only:");
  for (const s of scopes) {
    const items = benchmarkOnly.filter((r) => r.scope === s);
    if (!items.length) continue;
    console.log(`  ${s}:`, formatMetrics(metrics(items.map((r) => ({ actual: r.actualPrice, pred: r.pred })))));
  }

  const hourMetrics = metrics(
    withHours.map((r) => ({ actual: r.actualHours, pred: r.predHours })),
    "actual",
    "pred",
  );
  console.log("\nLABOR HOURS (live predictor):");
  console.log(formatMetrics(hourMetrics));

  const bootLive = bootstrapMae(live.map((r) => ({ actual: r.actualPrice, pred: r.pred })), bootstrapN);
  const bootHybrid = bootstrapMae(customerHybrid.map((r) => ({ actual: r.actualPrice, pred: r.pred })), bootstrapN);
  console.log("\nBootstrap MAE (500 resamples):");
  console.log(`  Live tool:  $${bootLive.low.toFixed(2)} – $${bootLive.high.toFixed(2)} (median $${bootLive.mid.toFixed(2)})`);
  console.log(`  Customer model: $${bootHybrid.low.toFixed(2)} – $${bootHybrid.high.toFixed(2)} (median $${bootHybrid.mid.toFixed(2)})`);

  const worst = [...live]
    .map((r) => ({ ...r, err: r.pred - r.actualPrice, ape: (Math.abs(r.pred - r.actualPrice) / r.actualPrice) * 100 }))
    .sort((a, b) => b.ape - a.ape)
    .slice(0, 8);

  console.log("\nLargest live-predictor misses:");
  for (const r of worst) {
    console.log(
      `  ${r.jobId} ${r.scope}: actual $${r.actualPrice} → pred $${r.pred.toFixed(0)} (${r.err >= 0 ? "+" : ""}${r.err.toFixed(0)}, ${r.ape.toFixed(0)}% err) sqft=${r.sqft}`,
    );
  }

  const report = {
    generatedAt: new Date().toISOString(),
    sourceFile: path.basename(jobsFile),
    totalJobs: rows.length,
    parcelEnriched: withParcel.length,
    parcelRate: withParcel.length / rows.length,
    livePredictor: {
      all: metrics(live.map((r) => ({ actual: r.actualPrice, pred: r.pred }))),
      exterior: metrics(byScopeLive.exterior.map((r) => ({ actual: r.actualPrice, pred: r.pred }))),
      interior: metrics(byScopeLive.interior.map((r) => ({ actual: r.actualPrice, pred: r.pred }))),
      interior_exterior: metrics(byScopeLive.interior_exterior.map((r) => ({ actual: r.actualPrice, pred: r.pred }))),
      parcelFound: metrics(withParcel.map((r) => ({ actual: r.actualPrice, pred: r.pred }))),
      noParcel: metrics(noParcel.map((r) => ({ actual: r.actualPrice, pred: r.pred }))),
      hours: hourMetrics,
      bootstrapMae: bootLive,
    },
    customerCalibrated: {
      mlBlend: blend,
      all: metrics(customerHybrid.map((r) => ({ actual: r.actualPrice, pred: r.pred }))),
      exterior: metrics(byScopeHybrid.exterior.map((r) => ({ actual: r.actualPrice, pred: r.pred }))),
      interior: metrics(byScopeHybrid.interior.map((r) => ({ actual: r.actualPrice, pred: r.pred }))),
      interior_exterior: metrics(byScopeHybrid.interior_exterior.map((r) => ({ actual: r.actualPrice, pred: r.pred }))),
      bootstrapMae: bootHybrid,
    },
    benchmarkOnly: {
      exterior: metrics(benchmarkOnly.filter((r) => r.scope === "exterior").map((r) => ({ actual: r.actualPrice, pred: r.pred }))),
      interior: metrics(benchmarkOnly.filter((r) => r.scope === "interior").map((r) => ({ actual: r.actualPrice, pred: r.pred }))),
      interior_exterior: metrics(
        benchmarkOnly.filter((r) => r.scope === "interior_exterior").map((r) => ({ actual: r.actualPrice, pred: r.pred })),
      ),
    },
    observedMedians: {
      exterior: customerCal.scopes?.exterior?.medianTicket,
      interior_exterior: customerCal.scopes?.interior_exterior?.medianTicket,
    },
    worstLiveErrors: worst.map((r) => ({
      jobId: r.jobId,
      scope: r.scope,
      actual: r.actualPrice,
      predicted: r.pred,
      ape: r.ape,
      sqft: r.sqft,
      parcelFound: r.parcelFound,
    })),
  };

  await fs.writeFile(reportFile, `${JSON.stringify(report, null, 2)}\n`);
  console.log(`\nReport saved: ${reportFile}`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});

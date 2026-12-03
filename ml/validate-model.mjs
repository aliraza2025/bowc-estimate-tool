import fs from "node:fs/promises";
import path from "node:path";
import { numberOrNull, parseCsv, pick } from "./lib/csv-utils.mjs";

const root = process.cwd();
const jobsFile = process.argv[2] || path.join(root, "calibration", "hcp-completed-jobs.csv");
const artifactsFile = path.join(root, "data", "model-artifacts.json");
const calibrationFile = path.join(root, "data", "calibration.json");
const rulesFile = path.join(root, "data", "rules.json");

function loadJson(p) {
  return fs.readFile(p, "utf8").then((r) => JSON.parse(r));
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
  const surfaces = estimateSurfaces(sqft, stories, rules);
  const pps = cal.derived.pricePerSurface[scope];
  const bench = cal.benchmarks[scope === "exterior" ? "exteriorOnlyAvg" : "interiorExteriorAvg"];
  const medianSurfaces = cal.derived.medianSurfaces || 47;
  const surfacePrice = surfaces * pps;
  const scaledBench = bench * (surfaces / medianSurfaces);
  return Math.round(((surfacePrice * 0.55 + scaledBench * 0.45)) * 100) / 100;
}

function mlPredict(row, model) {
  let pred = model.intercept;
  for (const [k, w] of Object.entries(model.coefficients)) pred += w * row[k];
  return pred;
}

function toFeatureRow(row) {
  const sqft = numberOrNull(pick(row, ["sqft"])) ?? 2000;
  const bedrooms = numberOrNull(pick(row, ["bedrooms"])) ?? 3;
  const bathrooms = numberOrNull(pick(row, ["bathrooms"])) ?? 2;
  const stories = numberOrNull(pick(row, ["stories"])) ?? 2;
  const scope = pick(row, ["scope"]);
  const lead = pick(row, ["leadsource"]);
  return {
    sqft,
    bedrooms,
    bathrooms,
    stories: Math.max(1, Math.min(3, Math.round(stories))),
    lead_angi: lead.includes("angi") ? 1 : 0,
    lead_lsa: lead.includes("lsa") ? 1 : 0,
    scope_interior_exterior: scope.includes("interior") ? 1 : 0,
    actualPrice: numberOrNull(pick(row, ["invoiceamount"])),
    actualHours: numberOrNull(pick(row, ["durationhours"])),
    scope,
  };
}

async function main() {
  const [jobsRaw, artifacts, cal, rules] = await Promise.all([
    fs.readFile(jobsFile, "utf8"),
    loadJson(artifactsFile),
    loadJson(calibrationFile),
    loadJson(rulesFile),
  ]);

  const rows = parseCsv(jobsRaw).map(toFeatureRow).filter((r) => r.actualPrice);
  const blend = artifacts.trainingRows >= 25 ? 0.35 : artifacts.trainingRows >= 8 ? 0.2 : 0;

  const byScope = { exterior: [], interior_exterior: [] };

  for (const r of rows) {
    const rulesPrice = rulesPredict(r.sqft, r.stories, r.scope, cal, rules);
    let mlPrice = mlPredict(r, artifacts.priceModel);
    mlPrice = Math.max(rulesPrice * 0.5, Math.min(rulesPrice * 1.8, mlPrice));
    const hybrid = Math.round((rulesPrice * (1 - blend) + mlPrice * blend) * 100) / 100;
    const err = hybrid - r.actualPrice;
    const pct = (Math.abs(err) / r.actualPrice) * 100;
    byScope[r.scope].push({ err, pct, actual: r.actualPrice, pred: hybrid, rules: rulesPrice, ml: mlPrice });
  }

  console.log(`\nValidation against ${rows.length} HCP jobs (ML blend ${Math.round(blend * 100)}%)\n`);

  for (const [scope, items] of Object.entries(byScope)) {
    if (!items.length) continue;
    const mae = items.reduce((s, i) => s + Math.abs(i.err), 0) / items.length;
    const mape = items.reduce((s, i) => s + i.pct, 0) / items.length;
    const rulesMae = items.reduce((s, i) => s + Math.abs(i.rules - i.actual), 0) / items.length;
    console.log(`${scope} (${items.length} jobs):`);
    console.log(`  Hybrid MAE: $${mae.toFixed(2)}  MAPE: ${mape.toFixed(1)}%`);
    console.log(`  Rules-only MAE: $${rulesMae.toFixed(2)}`);
  }

  const withHours = rows.filter((r) => r.actualHours);
  if (withHours.length) {
    let maeH = 0;
    for (const r of withHours) {
      const surfaces = estimateSurfaces(r.sqft, r.stories, rules);
      const est = 0.75 + surfaces * cal.derived.hoursPerSurface[r.scope];
      maeH += Math.abs(est - r.actualHours);
    }
    console.log(`\nDuration (${withHours.length} jobs with actual hours):`);
    console.log(`  Rules hours MAE: ${(maeH / withHours.length).toFixed(2)}h`);
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});

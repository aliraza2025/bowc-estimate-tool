import fs from "node:fs/promises";
import path from "node:path";
import { numberOrNull, parseCsv, pick } from "./lib/csv-utils.mjs";
import {
  isTrainingInvoice,
  normalizeTrainingRow,
} from "./lib/normalize-fields.mjs";

const root = process.cwd();
const args = process.argv.slice(2);
const defaultJobCsv = path.join(root, "calibration", "hcp-completed-jobs.csv");
const syntheticCsv = path.join(root, "calibration", "hcp-synthetic-training.csv");
const outputArg = args.find((a) => a.startsWith("--output="));
const calibrationArg = args.find((a) => a.startsWith("--calibration="));
const inputFile = args.find((a) => !a.startsWith("--")) || defaultJobCsv;
const outputFile = outputArg
  ? path.join(root, outputArg.split("=")[1])
  : path.join(root, "data", "model-artifacts.json");
const calibrationFile = calibrationArg
  ? path.join(root, calibrationArg.split("=")[1])
  : path.join(root, "data", "calibration.json");

const SCOPES = ["exterior", "interior", "interior_exterior"];

function median(arr) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

async function loadCalibration() {
  try {
    return JSON.parse(await fs.readFile(calibrationFile, "utf8"));
  } catch {
    return null;
  }
}

function toScopedFeatures(row, targetScope) {
  const scope = String(pick(row, ["scope", "service_scope"])).toLowerCase();
  if (scope !== targetScope) return null;

  const norm = normalizeTrainingRow(row, pick);
  const lead = String(pick(row, ["leadsource", "lead_source", "channel"])).toLowerCase();
  const yPrice = numberOrNull(pick(row, ["invoiceamount", "invoice amount", "amount", "jobtotal", "total"]));
  if (!isTrainingInvoice(yPrice, scope)) return null;

  const parcelFound = pick(row, ["parcelfound"]) === "true";
  const isDefaultSqft = norm.sqft === 2000 && !parcelFound;

  if (scope === "exterior") {
    if (isDefaultSqft) return null;
    if (norm.sqft > 4000) return null;
    if (norm.sqft / Math.max(1, norm.bedrooms) > 1100) return null;
  } else if (scope === "interior_exterior") {
    if (norm.sqft > 4500) return null;
    if (norm.sqft / Math.max(1, norm.bedrooms) > 1200) return null;
  } else {
    if (norm.sqft > 5000) return null;
  }

  return {
    sqft: norm.sqft / 1000,
    bedrooms: norm.bedrooms / 5,
    bathrooms: norm.bathrooms / 3,
    kind_townhome: 0,
    kind_condo: 0,
    kind_apartment: 0,
    lead_angi: lead.includes("angi") ? 1 : 0,
    lead_lsa: lead.includes("lsa") ? 1 : 0,
    yPrice,
  };
}

function olsFit(rows, targetKey) {
  const keys = [
    "sqft",
    "bedrooms",
    "bathrooms",
    "kind_townhome",
    "kind_condo",
    "kind_apartment",
    "lead_angi",
    "lead_lsa",
  ];
  const n = rows.length;
  if (n < 8) return null;
  const p = keys.length + 1;
  const xtx = Array.from({ length: p }, () => Array(p).fill(0));
  const xty = Array(p).fill(0);

  for (const row of rows) {
    const x = [1, ...keys.map((k) => row[k])];
    const y = row[targetKey];
    for (let i = 0; i < p; i++) {
      xty[i] += x[i] * y;
      for (let j = 0; j < p; j++) xtx[i][j] += x[i] * x[j];
    }
  }

  const aug = xtx.map((r, i) => [...r, xty[i]]);
  for (let col = 0; col < p; col++) {
    let pivot = col;
    for (let r = col + 1; r < p; r++) {
      if (Math.abs(aug[r][col]) > Math.abs(aug[pivot][col])) pivot = r;
    }
    [aug[col], aug[pivot]] = [aug[pivot], aug[col]];
    const div = aug[col][col] || 1e-9;
    for (let j = col; j <= p; j++) aug[col][j] /= div;
    for (let r = 0; r < p; r++) {
      if (r === col) continue;
      const factor = aug[r][col];
      for (let j = col; j <= p; j++) aug[r][j] -= factor * aug[col][j];
    }
  }
  const beta = aug.map((r) => r[p]);
  const intercept = beta[0];
  const coefficients = Object.fromEntries(keys.map((k, i) => [k, beta[i + 1]]));

  const residuals = rows.map((row) => {
    let pred = intercept;
    for (const k of keys) pred += coefficients[k] * row[k];
    return pred - row[targetKey];
  });
  const rmse = Math.sqrt(residuals.reduce((s, r) => s + r * r, 0) / n);
  return { intercept, coefficients, rmse };
}

function mae(rows, targetKey, model) {
  const errs = rows.map((row) => {
    let pred = model.intercept;
    for (const [k, w] of Object.entries(model.coefficients)) pred += w * row[k];
    return Math.abs(pred - row[targetKey]);
  });
  return errs.reduce((s, e) => s + e, 0) / (errs.length || 1);
}

function packModel(scope, model, rows) {
  return {
    version: `${scope}-${Date.now()}`,
    intercept: Number(model.intercept.toFixed(6)),
    coefficients: Object.fromEntries(
      Object.entries(model.coefficients).map(([k, v]) => [k, Number(v.toFixed(6))]),
    ),
    rmse: Number(model.rmse.toFixed(3)),
    mae: Number(mae(rows, "yPrice", model).toFixed(3)),
    trainingRows: rows.length,
  };
}

async function resolveTrainingRows() {
  try {
    await fs.access(inputFile);
    const raw = await fs.readFile(inputFile, "utf8");
    const parsed = parseCsv(raw);
    const byScope = Object.fromEntries(
      SCOPES.map((scope) => [
        scope,
        parsed.map((r) => toScopedFeatures(r, scope)).filter(Boolean),
      ]),
    );
    if (byScope.exterior.length >= 8 || byScope.interior_exterior.length >= 8) {
      return { file: inputFile, byScope, source: "scoped-customer" };
    }
  } catch {
    // fall through
  }

  try {
    await fs.access(syntheticCsv);
    const raw = await fs.readFile(syntheticCsv, "utf8");
    const rows = parseCsv(raw)
      .map((r) => toScopedFeatures({ ...r, scope: "exterior" }, "exterior"))
      .filter(Boolean);
    if (rows.length >= 8) {
      return { file: syntheticCsv, byScope: { exterior: rows, interior: [], interior_exterior: [] }, source: "synthetic-exterior" };
    }
  } catch {
    // fall through
  }

  throw new Error("No training data. Run: npm run import:jobs && npm run train:models");
}

function learnedMultipliers(byScope) {
  const extMed = median(byScope.exterior.map((r) => r.yPrice));
  const intMed = median(byScope.interior.map((r) => r.yPrice));
  const bothMed = median(byScope.interior_exterior.map((r) => r.yPrice));
  const interiorOnlyMultiplier = extMed > 0 ? Math.round((intMed / extMed) * 1000) / 1000 : 0.4;
  const interiorExteriorMultiplier = extMed > 0 ? Math.round((bothMed / extMed) * 1000) / 1000 : 1.4;
  return {
    interiorOnlyMultiplier: Math.min(0.55, Math.max(0.25, interiorOnlyMultiplier)),
    interiorExteriorMultiplier: Math.min(1.65, Math.max(1.1, interiorExteriorMultiplier)),
  };
}

async function main() {
  await loadCalibration();
  const { file, byScope, source } = await resolveTrainingRows();

  const exterior = olsFit(byScope.exterior, "yPrice");
  if (!exterior) throw new Error("Not enough exterior jobs to train model");

  const interior = olsFit(byScope.interior, "yPrice");
  const interiorExterior = olsFit(byScope.interior_exterior, "yPrice");
  const multipliers = learnedMultipliers(byScope);

  const artifact = {
    generatedAt: new Date().toISOString(),
    trainingSource: source,
    trainingFile: path.basename(file),
    trainingRows: byScope.exterior.length,
    interiorTrainingRows: byScope.interior.length,
    interiorExteriorTrainingRows: byScope.interior_exterior.length,
    interiorOnlyMultiplier: multipliers.interiorOnlyMultiplier,
    interiorExteriorMultiplier: multipliers.interiorExteriorMultiplier,
    exteriorPriceModel: packModel("exterior", exterior, byScope.exterior),
    interiorPriceModel: interior ? packModel("interior", interior, byScope.interior) : null,
    interiorExteriorPriceModel: interiorExterior
      ? packModel("interior_exterior", interiorExterior, byScope.interior_exterior)
      : null,
    priceModel: {
      version: `legacy-${Date.now()}`,
      intercept: Number(exterior.intercept.toFixed(6)),
      coefficients: {
        sqft: Number(exterior.coefficients.sqft?.toFixed(6) ?? 0),
        bedrooms: Number(exterior.coefficients.bedrooms?.toFixed(6) ?? 0),
        bathrooms: Number(exterior.coefficients.bathrooms?.toFixed(6) ?? 0),
        stories: 0,
        lead_angi: Number(exterior.coefficients.lead_angi?.toFixed(6) ?? 0),
        lead_lsa: Number(exterior.coefficients.lead_lsa?.toFixed(6) ?? 0),
        scope_interior_exterior: 0,
      },
      rmse: Number(exterior.rmse.toFixed(3)),
      mae: Number(mae(byScope.exterior, "yPrice", exterior).toFixed(3)),
    },
  };

  await fs.writeFile(outputFile, `${JSON.stringify(artifact, null, 2)}\n`);
  console.log(`Model artifacts → ${outputFile}`);
  console.log(`Source: ${source} (${path.basename(file)})`);
  console.log(`Exterior rows: ${byScope.exterior.length}  RMSE: $${artifact.exteriorPriceModel.rmse}`);
  console.log(`Interior rows: ${byScope.interior.length}  model: ${interior ? "yes" : "multiplier fallback"}`);
  console.log(`Both rows: ${byScope.interior_exterior.length}  model: ${interiorExterior ? "yes" : "multiplier fallback"}`);
  console.log(
    `Multipliers: interior ×${multipliers.interiorOnlyMultiplier}  both ×${multipliers.interiorExteriorMultiplier}`,
  );
}

main().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});

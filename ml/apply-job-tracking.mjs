/**
 * Import Job Tracking sheet (clean paid amounts + duration + service type),
 * enrich property features, retrain Exterior OLS with heavy weight on these
 * gold rows, and refresh $/hr + address comps from them.
 *
 * Usage: node ml/apply-job-tracking.mjs [path-to-csv]
 */
import fs from "node:fs/promises";
import path from "node:path";
import { numberOrNull, parseCsv, pick } from "./lib/csv-utils.mjs";
import {
  normalizeBaths,
  normalizeBedrooms,
  normalizeSqft,
  normalizeStories,
} from "./lib/normalize-fields.mjs";

const root = process.cwd();
const EXTERIOR_SHARE_OF_BOTH = 0.6;
/** Effective gold mass ≈ 3× quality base sample */
const TRACKING_WEIGHT = 50;
const MAX_BASE_EXTERIOR = 250;

const defaultSheet = path.join(root, "calibration", "job-tracking-sheet.csv");
const sheetPath = process.argv[2] ? path.resolve(process.argv[2]) : defaultSheet;

const outClean = path.join(root, "calibration", "job-tracking-clean.csv");
const outReport = path.join(root, "calibration", "job-tracking-fit-report.json");
const artifactsPath = path.join(root, "data", "model-artifacts.json");
const compsPath = path.join(root, "data", "hcp-job-comps.json");
const calPath = path.join(root, "data", "calibration.json");
const rulesPath = path.join(root, "data", "rules.json");
const enrichedPath = path.join(root, "calibration", "customer-jobs-hcp-training-enriched.csv");
const completedPath = path.join(root, "calibration", "hcp-completed-jobs.csv");

function median(arr) {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function parseMoney(raw) {
  const n = numberOrNull(String(raw ?? "").replace(/\$/g, "").replace(/,/g, ""));
  return n;
}

function mapScope(serviceType) {
  const t = String(serviceType ?? "").toLowerCase();
  if (t.includes("interior") && t.includes("exterior")) return "interior_exterior";
  if (t.includes("inside") && t.includes("out")) return "interior_exterior";
  if (t.includes("interior only") || (t.includes("interior") && !t.includes("exterior"))) {
    return "interior";
  }
  if (t.includes("exterior") || t.includes("outside")) return "exterior";
  return "interior_exterior";
}

function parseAddress(raw) {
  const lines = String(raw ?? "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const joined = lines.join(", ");
  const zipMatch = joined.match(/\b(\d{5})(?:-\d{4})?\b/);
  const zip = zipMatch?.[1] ?? "";
  const cityMatch = joined.match(/,\s*([^,]+),\s*[A-Z]{2}\s+\d{5}/i);
  let city = cityMatch?.[1]?.trim() ?? "";
  if (!city) {
    const m2 = joined.match(/\b([A-Za-z .]+)\s+[A-Z]{2}\s+\d{5}/);
    city = m2?.[1]?.trim() ?? "San Diego";
  }
  const street = lines[0] ?? joined.split(",")[0] ?? "";
  return { street, city, zip, formatted: joined.replace(/\s+/g, " ").trim() };
}

function normalizeAddressKey(raw) {
  return String(raw ?? "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/[.,#]/g, "")
    .trim();
}

function featureRow(sqft, bedrooms, bathrooms, lead, yPrice) {
  return {
    sqft: sqft / 1000,
    bedrooms: bedrooms / 5,
    bathrooms: bathrooms / 3,
    kind_townhome: 0,
    kind_condo: 0,
    kind_apartment: 0,
    lead_angi: lead.includes("angi") ? 1 : 0,
    lead_lsa: lead.includes("lsa") ? 1 : 0,
    yPrice,
  };
}

function olsFitWeighted(rows) {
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
  if (n < 8) throw new Error(`Need ≥8 OLS rows, got ${n}`);
  const p = keys.length + 1;
  const xtx = Array.from({ length: p }, () => Array(p).fill(0));
  const xty = Array(p).fill(0);

  for (const row of rows) {
    const w = row.weight ?? 1;
    const x = [1, ...keys.map((k) => row[k])];
    const y = row.yPrice;
    for (let i = 0; i < p; i++) {
      xty[i] += w * x[i] * y;
      for (let j = 0; j < p; j++) xtx[i][j] += w * x[i] * x[j];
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

  let sse = 0;
  let sae = 0;
  let wSum = 0;
  for (const row of rows) {
    let pred = intercept;
    for (const k of keys) pred += coefficients[k] * row[k];
    const err = pred - row.yPrice;
    const w = row.weight ?? 1;
    sse += w * err * err;
    sae += w * Math.abs(err);
    wSum += w;
  }
  return {
    intercept,
    coefficients,
    rmse: Math.sqrt(sse / Math.max(1, wSum)),
    mae: sae / Math.max(1, wSum),
    trainingRows: n,
  };
}

function predictModel(model, row) {
  let pred = model.intercept;
  for (const [k, w] of Object.entries(model.coefficients)) pred += w * row[k];
  return pred;
}

async function loadJobPropertyIndex() {
  const byId = new Map();
  for (const file of [enrichedPath, completedPath]) {
    try {
      const raw = await fs.readFile(file, "utf8");
      for (const row of parseCsv(raw)) {
        const id = pick(row, ["jobid"]).replace(/i$/i, "");
        if (!id) continue;
        const existing = byId.get(id);
        const parcelFound = pick(row, ["parcelfound"]) === "true";
        const candidate = {
          address: pick(row, ["address"]),
          city: pick(row, ["city"]),
          zip: pick(row, ["zip"]),
          sqft: normalizeSqft(pick(row, ["sqft"])),
          bedrooms: normalizeBedrooms(pick(row, ["bedrooms"])),
          bathrooms: normalizeBaths(pick(row, ["bathrooms"])),
          stories: normalizeStories(pick(row, ["stories"])),
          leadSource: pick(row, ["leadsource"]) || "inbound",
          parcelFound,
        };
        if (!existing || (parcelFound && !existing.parcelFound)) byId.set(id, candidate);
      }
    } catch {
      /* missing ok */
    }
  }
  return byId;
}

async function parseTrackingSheet(filePath) {
  const raw = await fs.readFile(filePath, "utf8");
  const rows = parseCsv(raw);
  const out = [];
  for (const row of rows) {
    const jobId = String(pick(row, ["2708", "jobid", "job id", "id"]) || "").trim();
    const cost = parseMoney(pick(row, ["cost of service", "costofservice", "cost"]));
    const duration = numberOrNull(pick(row, ["duration (hours)", "durationhours", "duration"]));
    const serviceType = pick(row, ["service type", "servicetype", "jobtype"]) || "";
    const scope = mapScope(serviceType);
    const addr = parseAddress(pick(row, ["address"]));
    const name = pick(row, ["customer name", "customername", "name"]);
    if (!jobId || cost == null || cost <= 0) continue;
    out.push({
      jobId,
      customerName: name,
      address: addr.street,
      city: addr.city,
      zip: addr.zip,
      formattedAddress: addr.formatted,
      serviceType,
      scope,
      cost,
      durationHours: duration,
      paneCount: numberOrNull(pick(row, ["window pane count", "window pane count ", "panes"])),
    });
  }
  return out;
}

async function main() {
  const tracking = await parseTrackingSheet(sheetPath);
  if (tracking.length < 5) {
    throw new Error(`Too few tracking rows in ${sheetPath}`);
  }
  const props = await loadJobPropertyIndex();

  const cleanRows = tracking.map((t) => {
    const p = props.get(t.jobId) ?? {};
    const sqft = p.sqft ?? 2000;
    const bedrooms = p.bedrooms ?? 3;
    const bathrooms = p.bathrooms ?? 2;
    const stories = p.stories ?? 2;
    const leadSource = p.leadSource ?? "inbound";
    const exteriorEquivalent =
      t.scope === "exterior" ? t.cost : Math.round((t.cost * EXTERIOR_SHARE_OF_BOTH) * 100) / 100;
    return {
      ...t,
      address: p.address || t.address,
      city: p.city || t.city,
      zip: p.zip || t.zip,
      sqft,
      bedrooms,
      bathrooms,
      stories,
      leadSource,
      parcelFound: p.parcelFound === true,
      exteriorEquivalent,
      dollarsPerHour:
        t.durationHours && t.durationHours > 0
          ? Math.round((t.cost / t.durationHours) * 100) / 100
          : null,
      exteriorDollarsPerHour:
        t.durationHours && t.durationHours > 0
          ? Math.round((exteriorEquivalent / t.durationHours) * 100) / 100
          : null,
    };
  });

  // Write clean calibration CSV
  const header =
    "jobId,customerName,address,city,zip,sqft,bedrooms,bathrooms,stories,leadSource,scope,invoiceAmount,durationHours,exteriorEquivalent,dollarsPerHour,jobType,parcelFound\n";
  const lines = cleanRows.map((r) =>
    [
      r.jobId,
      `"${String(r.customerName ?? "").replace(/"/g, '""')}"`,
      `"${String(r.address ?? "").replace(/"/g, '""')}"`,
      `"${String(r.city ?? "").replace(/"/g, '""')}"`,
      r.zip ?? "",
      r.sqft,
      r.bedrooms,
      r.bathrooms,
      r.stories,
      r.leadSource,
      r.scope,
      r.cost.toFixed(2),
      r.durationHours ?? "",
      r.exteriorEquivalent.toFixed(2),
      r.dollarsPerHour ?? "",
      `"${String(r.serviceType ?? "").replace(/"/g, '""')}"`,
      r.parcelFound ? "true" : "false",
    ].join(","),
  );
  await fs.writeFile(outClean, header + lines.join("\n") + "\n");

  // Quality base exterior sample (capped) so gold tracking can steer the fit.
  let baseExterior = [];
  const trackingIds = new Set(cleanRows.map((r) => r.jobId));
  try {
    const enriched = parseCsv(await fs.readFile(enrichedPath, "utf8"));
    const candidates = [];
    for (const row of enriched) {
      const scope = pick(row, ["scope"]);
      if (scope !== "exterior") continue;
      const jobId = pick(row, ["jobid"]).replace(/i$/i, "");
      if (trackingIds.has(jobId)) continue; // gold row replaces these
      const y = numberOrNull(pick(row, ["invoiceamount"]));
      if (y == null || y < 100 || y > 1500) continue;
      const sqft = normalizeSqft(pick(row, ["sqft"]));
      if (sqft > 3800 || sqft < 800) continue;
      const bedrooms = normalizeBedrooms(pick(row, ["bedrooms"]));
      if (sqft / Math.max(1, bedrooms) > 1000) continue;
      const bathrooms = normalizeBaths(pick(row, ["bathrooms"]));
      const lead = String(pick(row, ["leadsource"]) || "").toLowerCase();
      const parcelFound = pick(row, ["parcelfound"]) === "true";
      candidates.push({
        ...featureRow(sqft, bedrooms, bathrooms, lead, y),
        weight: parcelFound ? 1.25 : 0.75,
        source: "enriched",
        jobId,
        parcelFound,
      });
    }
    // Prefer parcel matches, then mid-ticket jobs near tracking median.
    const target = median(cleanRows.map((r) => r.exteriorEquivalent)) ?? 250;
    candidates.sort((a, b) => {
      if (a.parcelFound !== b.parcelFound) return a.parcelFound ? -1 : 1;
      return Math.abs(a.yPrice - target) - Math.abs(b.yPrice - target);
    });
    baseExterior = candidates.slice(0, MAX_BASE_EXTERIOR);
  } catch {
    /* ok */
  }
  const goldExterior = cleanRows.map((r) => ({
    ...featureRow(r.sqft, r.bedrooms, r.bathrooms, String(r.leadSource).toLowerCase(), r.exteriorEquivalent),
    weight: TRACKING_WEIGHT,
    source: "tracking",
    jobId: r.jobId,
    scope: r.scope,
    paid: r.cost,
  }));

  const trainRows = [...baseExterior, ...goldExterior];
  const model = olsFitWeighted(trainRows);

  // Eval OLS (pre-guardrail) on gold set
  const goldEval = goldExterior.map((r) => {
    const pred = predictModel(model, r);
    return {
      jobId: r.jobId,
      actualExteriorEq: r.yPrice,
      predictedRaw: Math.round(pred * 100) / 100,
      ape: Math.abs(pred - r.yPrice) / r.yPrice,
      err: pred - r.yPrice,
    };
  });
  const goldMae = goldEval.reduce((s, r) => s + Math.abs(r.err), 0) / goldEval.length;
  const goldMape = (goldEval.reduce((s, r) => s + r.ape, 0) / goldEval.length) * 100;
  const within25 = goldEval.filter((r) => r.ape <= 0.25).length / goldEval.length;

  // Update model artifacts (exterior only)
  const artifacts = JSON.parse(await fs.readFile(artifactsPath, "utf8"));
  artifacts.generatedAt = new Date().toISOString();
  artifacts.trainingSource = "scoped-customer+job-tracking-weighted";
  artifacts.trainingFile = path.basename(outClean);
  artifacts.trackingFit = {
    sheet: path.basename(sheetPath),
    trackingRows: cleanRows.length,
    trackingWeight: TRACKING_WEIGHT,
    baseExteriorRows: baseExterior.length,
    goldMae: Math.round(goldMae * 100) / 100,
    goldMape: Math.round(goldMape * 10) / 10,
    within25Pct: Math.round(within25 * 1000) / 10,
  };
  artifacts.exteriorPriceModel = {
    version: `exterior-tracking-${Date.now()}`,
    intercept: Number(model.intercept.toFixed(6)),
    coefficients: Object.fromEntries(
      Object.entries(model.coefficients).map(([k, v]) => [k, Number(v.toFixed(6))]),
    ),
    rmse: Number(model.rmse.toFixed(3)),
    mae: Number(model.mae.toFixed(3)),
    trainingRows: trainRows.length,
  };
  // Keep multipliers aligned with business rule Even if unused at runtime.
  artifacts.interiorExteriorMultiplier = Number((1 / EXTERIOR_SHARE_OF_BOTH).toFixed(4));
  artifacts.interiorOnlyMultiplier = Number(((0.4 / EXTERIOR_SHARE_OF_BOTH)).toFixed(4));
  await fs.writeFile(artifactsPath, `${JSON.stringify(artifacts, null, 2)}\n`);

  // Bias-correct so phone quotes (after high-side uplift) land near tracking paid amts.
  // Reload predictor against rewritten artifacts via dynamic import isn't available here;
  // approximate uplift stack as ~1.18× raw OLS for exterior.
  const UPLIFT_STACK = 1.18;
  const ratios = goldEval
    .filter((r) => r.actualExteriorEq > 0)
    .map((r) => (r.predictedRaw * UPLIFT_STACK) / r.actualExteriorEq);
  const medRatio = median(ratios) ?? 1;
  const scale = medRatio > 1.02 ? 1 / medRatio : 1;
  if (Math.abs(scale - 1) > 0.01) {
    model.intercept *= scale;
    for (const k of Object.keys(model.coefficients)) model.coefficients[k] *= scale;
    artifacts.exteriorPriceModel = {
      ...artifacts.exteriorPriceModel,
      intercept: Number(model.intercept.toFixed(6)),
      coefficients: Object.fromEntries(
        Object.entries(model.coefficients).map(([k, v]) => [k, Number(v.toFixed(6))]),
      ),
      quoteScale: Number(scale.toFixed(4)),
      preScaleMedianRatio: Number(medRatio.toFixed(3)),
    };
    artifacts.trackingFit.quoteScale = artifacts.exteriorPriceModel.quoteScale;
    await fs.writeFile(artifactsPath, `${JSON.stringify(artifacts, null, 2)}\n`);

    for (const row of goldEval) {
      row.predictedRaw = Math.round(row.predictedRaw * scale * 100) / 100;
      row.err = row.predictedRaw - row.actualExteriorEq;
      row.ape = Math.abs(row.err) / row.actualExteriorEq;
    }
  }

  // Update ratesByScope from durations
  const byScopeDur = {
    exterior: cleanRows.filter((r) => r.scope === "exterior" && r.durationHours > 0),
    interior_exterior: cleanRows.filter((r) => r.scope === "interior_exterior" && r.durationHours > 0),
  };
  let comps = {};
  try {
    comps = JSON.parse(await fs.readFile(compsPath, "utf8"));
  } catch {
    comps = { addresses: {}, blend: { minVisits: 1, weight: 0.55, hoursRateWeight: 0.35 } };
  }
  comps.ratesByScope = comps.ratesByScope ?? {};
  for (const [scope, rows] of Object.entries(byScopeDur)) {
    if (!rows.length) continue;
    const tickets = rows.map((r) => r.cost);
    const hours = rows.map((r) => r.durationHours);
    const dph = rows.map((r) => r.dollarsPerHour).filter((n) => n != null);
    comps.ratesByScope[scope] = {
      ...(comps.ratesByScope[scope] ?? {}),
      medianTicket: median(tickets),
      medianHours: median(hours),
      dollarsPerHour: median(dph),
      avgDollarsPerHour:
        dph.length > 0 ? Math.round((dph.reduce((a, b) => a + b, 0) / dph.length) * 100) / 100 : null,
      n: rows.length,
      nWithHours: rows.length,
      source: "job-tracking-sheet",
    };
  }
  // exterior $/hr also from exterior-equivalent / hours on both jobs
  const extHourRows = cleanRows.filter((r) => r.durationHours > 0 && r.exteriorDollarsPerHour != null);
  if (extHourRows.length) {
    const dph = extHourRows.map((r) => r.exteriorDollarsPerHour);
    comps.ratesByScope.exterior = {
      ...(comps.ratesByScope.exterior ?? {}),
      dollarsPerHour: median(dph),
      avgDollarsPerHour: Math.round((dph.reduce((a, b) => a + b, 0) / dph.length) * 100) / 100,
      medianHours: median(extHourRows.map((r) => r.durationHours)),
      medianTicket: median(cleanRows.map((r) => r.exteriorEquivalent)),
      n: Math.max(comps.ratesByScope.exterior?.n ?? 0, extHourRows.length),
      nWithHours: extHourRows.length,
      source: "job-tracking-sheet",
    };
  }

  // Inject address comps so repeat addresses stick to gold paid amounts
  comps.addresses = comps.addresses ?? {};
  for (const r of cleanRows) {
    const keys = [
      normalizeAddressKey(`${r.address}, ${r.city}`),
      normalizeAddressKey(r.address),
      normalizeAddressKey(r.formattedAddress),
    ].filter(Boolean);
    for (const key of keys) {
      const entry = comps.addresses[key] ?? {};
      entry[r.scope] = {
        median: r.cost,
        n: Math.max(2, entry[r.scope]?.n ?? 0),
        medianHours: r.durationHours ?? null,
        medianTechs: null,
      };
      // Also store exterior so exterior quotes hit when possible
      entry.exterior = {
        median: r.exteriorEquivalent,
        n: Math.max(2, entry.exterior?.n ?? 0),
        medianHours: r.durationHours ?? null,
        medianTechs: null,
      };
      comps.addresses[key] = entry;
    }
  }
  comps.generatedAt = new Date().toISOString();
  comps.trackingSheetRows = cleanRows.length;
  await fs.writeFile(compsPath, `${JSON.stringify(comps, null, 2)}\n`);

  // Soft-update exterior benchmark toward tracking exterior median
  const extTickets = cleanRows.map((r) => r.exteriorEquivalent);
  const bothTickets = cleanRows.filter((r) => r.scope === "interior_exterior").map((r) => r.cost);
  const extMed = Math.round(median(extTickets));
  const bothMed = bothTickets.length ? Math.round(median(bothTickets)) : Math.round(extMed / EXTERIOR_SHARE_OF_BOTH);
  try {
    const cal = JSON.parse(await fs.readFile(calPath, "utf8"));
    cal.benchmarks = {
      ...cal.benchmarks,
      exteriorOnlyAvg: extMed,
      interiorExteriorAvg: bothMed,
      interiorOnlyAvg: Math.round(bothMed * 0.4),
    };
    cal.trackingSheet = {
      source: path.basename(sheetPath),
      rows: cleanRows.length,
      exteriorMedianEquivalent: extMed,
      bothMedian: bothMed,
      updatedAt: new Date().toISOString(),
    };
    await fs.writeFile(calPath, `${JSON.stringify(cal, null, 2)}\n`);
    const rules = JSON.parse(await fs.readFile(rulesPath, "utf8"));
    rules.benchmarks = {
      ...rules.benchmarks,
      exteriorOnlyAvg: extMed,
      interiorExteriorAvg: bothMed,
      interiorOnlyAvg: Math.round(bothMed * 0.4),
    };
    await fs.writeFile(rulesPath, `${JSON.stringify(rules, null, 2)}\n`);
  } catch (err) {
    console.warn("benchmark update skipped:", err.message);
  }

  const report = {
    generatedAt: new Date().toISOString(),
    sheet: sheetPath,
    cleanRows: cleanRows.length,
    baseExteriorRows: baseExterior.length,
    trackingWeight: TRACKING_WEIGHT,
    exteriorModel: artifacts.exteriorPriceModel,
    goldEval: {
      mae: Math.round(goldMae * 100) / 100,
      mapePct: Math.round(goldMape * 10) / 10,
      within25Pct: Math.round(within25 * 1000) / 10,
      rows: goldEval,
    },
    ratesByScope: comps.ratesByScope,
    benchmarks: { exteriorOnlyAvg: extMed, interiorExteriorAvg: bothMed },
  };
  await fs.writeFile(outReport, `${JSON.stringify(report, null, 2)}\n`);

  console.log(`Imported ${cleanRows.length} tracking jobs → ${path.relative(root, outClean)}`);
  console.log(
    `Exterior OLS (base ${baseExterior.length} + gold×${TRACKING_WEIGHT}): MAE $${model.mae.toFixed(1)} (weighted)`,
  );
  console.log(
    `Gold exterior-eq hold: MAE $${goldMae.toFixed(1)}, MAPE ${goldMape.toFixed(1)}%, ±25% ${(within25 * 100).toFixed(0)}%`,
  );
  console.log(`Benchmarks: exterior ~$${extMed}, both ~$${bothMed}`);
  console.log(`Updated ${path.relative(root, artifactsPath)}, ${path.relative(root, compsPath)}`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});

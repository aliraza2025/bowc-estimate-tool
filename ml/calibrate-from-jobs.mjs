import fs from "node:fs/promises";
import path from "node:path";
import { numberOrNull, parseCsv, pick } from "./lib/csv-utils.mjs";
import { isTrainingInvoice, normalizeTrainingRow } from "./lib/normalize-fields.mjs";

const root = process.cwd();
const args = process.argv.slice(2);
const inputFile = args.find((a) => !a.startsWith("--")) || path.join(root, "calibration", "hcp-completed-jobs.csv");
const outputArg = args.find((a) => a.startsWith("--output="));
const outputFile = outputArg
  ? path.join(root, outputArg.split("=")[1])
  : path.join(root, "data", "calibration.json");
const rulesFile = path.join(root, "data", "rules.json");

function median(arr) {
  if (!arr.length) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function avg(arr) {
  return arr.length ? arr.reduce((s, v) => s + v, 0) / arr.length : 0;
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

async function main() {
  const raw = await fs.readFile(inputFile, "utf8");
  const rules = JSON.parse(await fs.readFile(rulesFile, "utf8"));
  const rows = parseCsv(raw);

  const scopes = {
    exterior: { amounts: [], hours: [], surfaces: [], hourSurfaces: [] },
    interior: { amounts: [], hours: [], surfaces: [], hourSurfaces: [] },
    interior_exterior: { amounts: [], hours: [], surfaces: [], hourSurfaces: [] },
  };

  let parcelHits = 0;

  for (const row of rows) {
    const scope = pick(row, ["scope"]);
    if (!scopes[scope]) continue;

    const amount = numberOrNull(pick(row, ["invoiceamount", "invoice amount"]));
    if (!isTrainingInvoice(amount, scope)) continue;

    const hours = numberOrNull(pick(row, ["durationhours", "duration hours"]));
    const norm = normalizeTrainingRow(row, pick);
    const surfaces = estimateSurfaces(norm.sqft, norm.stories, rules);

    scopes[scope].amounts.push(amount);
    scopes[scope].surfaces.push(surfaces);
    if (hours && hours >= 0.5 && hours <= 12) {
      scopes[scope].hours.push(hours);
      scopes[scope].hourSurfaces.push(surfaces);
    }

    if (pick(row, ["parcelfound"]) === "true") parcelHits += 1;
  }

  const medianSurfaces = median([
    ...scopes.exterior.surfaces,
    ...scopes.interior.surfaces,
    ...scopes.interior_exterior.surfaces,
  ]);

  const extAvg = avg(scopes.exterior.amounts);
  const intAvg = avg(scopes.interior.amounts);
  const ieAvg = avg(scopes.interior_exterior.amounts);
  const extMed = median(scopes.exterior.amounts);
  const intMed = median(scopes.interior.amounts);
  const ieMed = median(scopes.interior_exterior.amounts);

  const extPerSurface =
    Math.round(
      (avg(scopes.exterior.amounts.map((a, i) => a / scopes.exterior.surfaces[i])) || extAvg / medianSurfaces) *
        100,
    ) / 100;
  const iePerSurface =
    Math.round(
      (avg(scopes.interior_exterior.amounts.map((a, i) => a / scopes.interior_exterior.surfaces[i])) ||
        ieAvg / medianSurfaces) *
        100,
    ) / 100;

  const extHps =
    scopes.exterior.hourSurfaces.length > 0
      ? Math.round(
          (avg(scopes.exterior.hours.map((h, i) => h / scopes.exterior.hourSurfaces[i])) || 0) * 1000,
        ) / 1000
      : 0.051;
  const ieHps =
    scopes.interior_exterior.hourSurfaces.length > 0
      ? Math.round(
          (avg(scopes.interior_exterior.hours.map((h, i) => h / scopes.interior_exterior.hourSurfaces[i])) || 0) *
            1000,
        ) / 1000
      : 0.068;

  const intHours = avg(scopes.interior.hours);
  const extHours = avg(scopes.exterior.hours);
  const ieHours = avg(scopes.interior_exterior.hours);

  const calibration = {
    generatedAt: new Date().toISOString(),
    sourceFile: path.basename(inputFile),
    summary: {
      totalJobs: rows.length,
      totalRevenue: Math.round(rows.reduce((s, r) => s + (numberOrNull(pick(r, ["invoiceamount"])) ?? 0), 0) * 100) / 100,
      windowJobCount: rows.length,
      parcelMatchRate: Math.round((parcelHits / Math.max(1, rows.length)) * 100),
      minTrainingInvoice: 100,
    },
    scopes: {
      exterior: {
        jobCount: scopes.exterior.amounts.length,
        avgTicket: Math.round(extAvg * 100) / 100,
        medianTicket: Math.round(extMed * 100) / 100,
        avgHours: Math.round(extHours * 100) / 100,
        hoursSample: scopes.exterior.hours.length,
      },
      interior: {
        jobCount: scopes.interior.amounts.length,
        avgTicket: Math.round(intAvg * 100) / 100,
        medianTicket: Math.round(intMed * 100) / 100,
        avgHours: Math.round(intHours * 100) / 100,
        hoursSample: scopes.interior.hours.length,
      },
      interior_exterior: {
        jobCount: scopes.interior_exterior.amounts.length,
        avgTicket: Math.round(ieAvg * 100) / 100,
        medianTicket: Math.round(ieMed * 100) / 100,
        avgHours: Math.round(ieHours * 100) / 100,
        hoursSample: scopes.interior_exterior.hours.length,
      },
    },
    bundles: {
      50: { listPrice: 275, observedPrice: null, jobCount: 0 },
      100: { listPrice: 500, observedPrice: 500, jobCount: 0 },
    },
    derived: {
      medianSurfaces,
      pricePerSurface: {
        exterior: extPerSurface,
        interior_exterior: iePerSurface,
      },
      hoursPerSurface: {
        exterior: extHps,
        interior_exterior: ieHps,
      },
    },
    benchmarks: {
      exteriorOnlyAvg: Math.round(extMed * 100) / 100,
      interiorOnlyAvg: Math.round(intMed * 100) / 100,
      interiorExteriorAvg: Math.round(ieMed * 100) / 100,
    },
    confidence: {
      exterior: scopes.exterior.amounts.length >= 100 ? "high" : "medium",
      interior: scopes.interior.amounts.length >= 50 ? "medium" : "low",
      interior_exterior: scopes.interior_exterior.amounts.length >= 100 ? "high" : "medium",
    },
  };

  await fs.writeFile(outputFile, `${JSON.stringify(calibration, null, 2)}\n`);

  const updatedRules = {
    ...rules,
    benchmarks: {
      ...rules.benchmarks,
      exteriorOnlyAvg: calibration.benchmarks.exteriorOnlyAvg,
      interiorOnlyAvg: calibration.benchmarks.interiorOnlyAvg,
      interiorExteriorAvg: calibration.benchmarks.interiorExteriorAvg,
    },
  };
  await fs.writeFile(rulesFile, `${JSON.stringify(updatedRules, null, 2)}\n`);

  console.log(`Calibration from ${rows.length} real jobs → ${outputFile}`);
  console.log(`Exterior: median $${calibration.benchmarks.exteriorOnlyAvg} (${scopes.exterior.amounts.length} jobs, ≥$100)`);
  console.log(`Interior: median $${calibration.benchmarks.interiorOnlyAvg} (${scopes.interior.amounts.length} jobs)`);
  console.log(`Both: median $${calibration.benchmarks.interiorExteriorAvg} (${scopes.interior_exterior.amounts.length} jobs)`);
  console.log(`Hours/surface: ext ${extHps}h, I&E ${ieHps}h (from ${scopes.exterior.hours.length + scopes.interior_exterior.hours.length} jobs with duration)`);
  console.log(`Parcel match rate: ${calibration.summary.parcelMatchRate}%`);
}

main().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});

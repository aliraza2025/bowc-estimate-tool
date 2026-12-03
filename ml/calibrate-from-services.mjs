import fs from "node:fs/promises";
import path from "node:path";
import { numberOrNull, parseCsv, pick } from "./lib/csv-utils.mjs";

const root = process.cwd();
const inputFile = process.argv[2] || path.join(root, "calibration", "services_on_jobs_report.csv");
const outputFile = path.join(root, "data", "calibration.json");
const rulesFile = path.join(root, "data", "rules.json");
const trainingOutput = path.join(root, "calibration", "hcp-synthetic-training.csv");

const SERVICE_CLASSIFIERS = [
  { scope: "bundle_50", pattern: /\b50\s*surfaces?\b/i },
  { scope: "bundle_100", pattern: /\b100\s*surfaces?\b/i },
  {
    scope: "interior_exterior",
    pattern: /interior\s*(?:&|and)\s*exterior|window cleaning\s*-\s*interior/i,
  },
  {
    scope: "exterior",
    pattern: /exterior\s*only|window cleaning\s*-\s*exterior/i,
  },
  { scope: "gutter", pattern: /gutter/i },
  { scope: "solar", pattern: /solar/i },
  { scope: "fee", pattern: /credit card fee/i },
  { scope: "unassigned", pattern: /unassigned/i },
  { scope: "total", pattern: /^total$/i },
];

function classifyService(name) {
  const normalized = String(name ?? "").trim();
  for (const { scope, pattern } of SERVICE_CLASSIFIERS) {
    if (pattern.test(normalized)) return scope;
  }
  if (/window/i.test(normalized)) return "window_other";
  return "other";
}

function medianSurfacesForSqft(rules, sqft) {
  for (const band of rules.sqftBands) {
    if (sqft >= band.min && (band.max == null || sqft <= band.max)) {
      return Math.round(band.basePanes * (rules.storyMultipliers["2"] ?? 1.12));
    }
  }
  return 47;
}

function derivePricePerSurface(avgTicket, medianSurfaces) {
  if (!avgTicket || !medianSurfaces) return null;
  return Math.round((avgTicket / medianSurfaces) * 100) / 100;
}

function deriveHoursPerSurface(pricePerSurface, scope) {
  const base = scope === "interior_exterior" ? 0.095 : 0.065;
  const refPrice = scope === "interior_exterior" ? 11.5 : 7.5;
  return Math.round(base * (pricePerSurface / refPrice) * 1000) / 1000;
}

async function main() {
  const raw = await fs.readFile(inputFile, "utf8");
  const rules = JSON.parse(await fs.readFile(rulesFile, "utf8"));
  const rows = parseCsv(raw);

  const scopes = {
    exterior: { jobCount: 0, totalRevenue: 0, totalQuantity: 0, lines: [] },
    interior_exterior: { jobCount: 0, totalRevenue: 0, totalQuantity: 0, lines: [] },
    unassigned: { jobCount: 0, totalRevenue: 0, totalQuantity: 0, lines: [] },
    window_other: { jobCount: 0, totalRevenue: 0, totalQuantity: 0, lines: [] },
  };
  const bundles = {
    50: { observedPrice: null, jobCount: 0, listPrice: 275 },
    100: { observedPrice: null, jobCount: 0, listPrice: 500 },
  };
  const addons = { gutter: 0, solar: 0 };

  let totalJobs = 0;
  let totalRevenue = 0;

  for (const row of rows) {
    const name = pick(row, ["service item name", "service", "name"]);
    const classification = classifyService(name);
    if (classification === "total") {
      totalJobs = numberOrNull(pick(row, ["job count"])) ?? 0;
      totalRevenue = numberOrNull(pick(row, ["gross revenue"])) ?? 0;
      continue;
    }
    if (classification === "fee" || classification === "other") continue;

    const jobCount = numberOrNull(pick(row, ["job count"])) ?? 0;
    const revenue = numberOrNull(pick(row, ["gross revenue"])) ?? 0;
    const quantity = numberOrNull(pick(row, ["total quantity"])) ?? 0;

    if (classification === "bundle_50") {
      bundles[50].jobCount += jobCount;
      bundles[50].observedPrice = revenue / Math.max(1, quantity);
      continue;
    }
    if (classification === "bundle_100") {
      bundles[100].jobCount += jobCount;
      bundles[100].observedPrice = revenue / Math.max(1, quantity);
      continue;
    }
    if (classification === "gutter") {
      addons.gutter += revenue;
      continue;
    }
    if (classification === "solar") {
      addons.solar += revenue;
      continue;
    }

    const bucket = scopes[classification] ?? scopes.window_other;
    bucket.jobCount += jobCount;
    bucket.totalRevenue += revenue;
    bucket.totalQuantity += quantity;
    bucket.lines.push({ name, jobCount, revenue, quantity });
  }

  const medianSurfaces = medianSurfacesForSqft(rules, 2000);
  const extStats = scopes.exterior;
  const ieStats = scopes.interior_exterior;

  const extAvg =
    extStats.jobCount > 0 ? extStats.totalRevenue / extStats.jobCount : rules.benchmarks.exteriorOnlyAvg;
  const ieAvg =
    ieStats.jobCount > 0
      ? ieStats.totalRevenue / ieStats.jobCount
      : rules.benchmarks.interiorExteriorAvg;

  let extPerSurface = derivePricePerSurface(extAvg, medianSurfaces);
  let iePerSurface = derivePricePerSurface(ieAvg, medianSurfaces);

  const bundle50Rate = bundles[50].observedPrice ? bundles[50].observedPrice / 50 : 5.5;
  const bundle100Rate = bundles[100].observedPrice ? bundles[100].observedPrice / 100 : 5.0;
  const bundleImpliedExt = (bundle50Rate + bundle100Rate) / 2;

  if (extPerSurface) {
    extPerSurface = Math.round((extPerSurface * 0.6 + bundleImpliedExt * 0.4) * 100) / 100;
  } else {
    extPerSurface = bundleImpliedExt;
  }

  const pricebookRatio =
    rules.benchmarks.interiorExteriorAvg / Math.max(rules.benchmarks.exteriorOnlyAvg, 1);
  if (!iePerSurface || ieStats.jobCount < 5) {
    iePerSurface = Math.round(extPerSurface * pricebookRatio * 100) / 100;
  }

  const hoursPerSurface = {
    exterior: deriveHoursPerSurface(extPerSurface, "exterior"),
    interior_exterior: deriveHoursPerSurface(iePerSurface, "interior_exterior"),
  };

  const calibration = {
    generatedAt: new Date().toISOString(),
    sourceFile: path.basename(inputFile),
    summary: {
      totalJobs,
      totalRevenue: Math.round(totalRevenue * 100) / 100,
      windowJobCount: extStats.jobCount + ieStats.jobCount,
    },
    scopes: {
      exterior: {
        jobCount: extStats.jobCount,
        totalRevenue: Math.round(extStats.totalRevenue * 100) / 100,
        avgTicket: Math.round(extAvg * 100) / 100,
        lines: extStats.lines,
      },
      interior_exterior: {
        jobCount: ieStats.jobCount,
        totalRevenue: Math.round(ieStats.totalRevenue * 100) / 100,
        avgTicket: Math.round(ieAvg * 100) / 100,
        lines: ieStats.lines,
      },
      unassigned: {
        jobCount: scopes.unassigned.jobCount,
        totalRevenue: Math.round(scopes.unassigned.totalRevenue * 100) / 100,
        avgTicket:
          scopes.unassigned.jobCount > 0
            ? Math.round((scopes.unassigned.totalRevenue / scopes.unassigned.jobCount) * 100) / 100
            : null,
      },
    },
    bundles: {
      50: {
        listPrice: bundles[50].listPrice,
        observedPrice: bundles[50].observedPrice
          ? Math.round(bundles[50].observedPrice * 100) / 100
          : null,
        jobCount: bundles[50].jobCount,
      },
      100: {
        listPrice: bundles[100].listPrice,
        observedPrice: bundles[100].observedPrice
          ? Math.round(bundles[100].observedPrice * 100) / 100
          : null,
        jobCount: bundles[100].jobCount,
      },
    },
    derived: {
      medianSurfaces,
      pricePerSurface: {
        exterior: extPerSurface,
        interior_exterior: iePerSurface,
      },
      hoursPerSurface,
      bundleImpliedExtRate: Math.round(bundleImpliedExt * 100) / 100,
    },
    benchmarks: {
      exteriorOnlyAvg: Math.round(extAvg * 100) / 100,
      interiorExteriorAvg: Math.round(ieAvg * 100) / 100,
    },
    confidence: {
      exterior: extStats.jobCount >= 10 ? "high" : extStats.jobCount >= 3 ? "medium" : "low",
      interior_exterior: ieStats.jobCount >= 10 ? "high" : ieStats.jobCount >= 3 ? "medium" : "low",
    },
  };

  await fs.writeFile(outputFile, `${JSON.stringify(calibration, null, 2)}\n`);

  const trainingRows = [];
  for (const band of rules.sqftBands) {
    const midSqft =
      band.max == null ? band.min + 800 : Math.round((band.min + band.max) / 2);
    const surfaces = Math.round(band.basePanes * (rules.storyMultipliers["2"] ?? 1.12));
    const stories = midSqft < 1600 ? 1 : 2;
    const bedrooms = midSqft < 1400 ? 2 : midSqft < 2200 ? 3 : 4;
    const bathrooms = bedrooms >= 4 ? 3 : 2;

    for (const scope of ["exterior", "interior_exterior"]) {
      const pps = calibration.derived.pricePerSurface[scope];
      const price = Math.round(surfaces * pps * 100) / 100;
      const hours = Math.round((0.75 + surfaces * calibration.derived.hoursPerSurface[scope]) * 100) / 100;
      trainingRows.push({
        sqft: midSqft,
        bedrooms,
        bathrooms,
        stories,
        leadSource: "angi",
        scope,
        invoiceAmount: price,
        durationHours: hours,
      });
    }
  }

  const header = "sqft,bedrooms,bathrooms,stories,leadSource,scope,invoiceAmount,durationHours\n";
  const body = trainingRows
    .map(
      (r) =>
        `${r.sqft},${r.bedrooms},${r.bathrooms},${r.stories},${r.leadSource},${r.scope},${r.invoiceAmount},${r.durationHours}`,
    )
    .join("\n");
  await fs.writeFile(trainingOutput, `${header}${body}\n`);

  const updatedRules = {
    ...rules,
    benchmarks: calibration.benchmarks,
  };
  await fs.writeFile(rulesFile, `${JSON.stringify(updatedRules, null, 2)}\n`);

  console.log(`Calibration written to ${outputFile}`);
  console.log(`Synthetic training CSV: ${trainingOutput} (${trainingRows.length} rows)`);
  console.log(`Updated benchmarks in ${rulesFile}`);
  console.log(
    `HCP avg tickets — exterior: $${calibration.benchmarks.exteriorOnlyAvg}, I&E: $${calibration.benchmarks.interiorExteriorAvg}`,
  );
  console.log(
    `Derived $/surface — exterior: $${extPerSurface}, I&E: $${iePerSurface}`,
  );
}

main().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});

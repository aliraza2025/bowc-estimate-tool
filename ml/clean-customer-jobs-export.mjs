import fs from "node:fs/promises";
import path from "node:path";
import { numberOrNull, parseCsv, pick } from "./lib/csv-utils.mjs";
import { cleanJobId, parseDuration, parseHcpAddress } from "./lib/hcp-export.mjs";
import { classifyJobDescription, categoryToEstimateScope } from "./lib/window-job-filter.mjs";
import { parseDescriptionSignals } from "./lib/description-signals.mjs";

const root = process.cwd();
const args = process.argv.slice(2);
const inputFile =
  args.find((a) => !a.startsWith("--")) ||
  path.join(root, "calibration", "customer-jobs-export.csv");

const outDir = path.join(root, "calibration");
// Default: include mixed jobs when Job description has extractable window-only $.
const includeMixed = !args.includes("--pure-only");
const includeSelect = args.includes("--include-select");

function csvEscape(v) {
  const s = String(v ?? "");
  return s.includes(",") || s.includes('"') || s.includes("\n") ? `"${s.replace(/"/g, '""')}"` : s;
}

function rowToCsv(headers, row) {
  return headers.map((h) => csvEscape(row[h])).join(",");
}

function parsePaidAmount(row) {
  return numberOrNull(pick(row, ["paid amount", "job amount", "amount"]));
}

function median(arr) {
  if (!arr.length) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round(((sorted[mid - 1] + sorted[mid]) / 2) * 100) / 100;
}

async function main() {
  const raw = await fs.readFile(inputFile, "utf8");
  const rows = parseCsv(raw);
  console.log(`Read ${rows.length} rows from ${inputFile}`);
  console.log(`Options: includeMixed=${includeMixed} includeSelect=${includeSelect}`);

  const enriched = [];
  const buckets = {
    included: [],
    excluded: [],
    mixed: [],
    ambiguous: [],
    unspecified: [],
  };
  let windowAmountOverrides = 0;

  for (const row of rows) {
    const desc = pick(row, ["job description"]);
    const classification = classifyJobDescription(desc);
    const signals = parseDescriptionSignals(desc);
    const paidAmount = parsePaidAmount(row);
    const windowAmount = classification.windowAmount ?? signals.windowAmount;

    let pricingAmount = paidAmount;
    if (windowAmount != null && windowAmount >= 50) {
      if (
        classification.category === "mixed_window_plus_other" ||
        (paidAmount != null && Math.abs(paidAmount - windowAmount) > 1)
      ) {
        pricingAmount = windowAmount;
        windowAmountOverrides += 1;
      }
    }

    const record = {
      jobId: cleanJobId(pick(row, ["job #"])),
      customerName: pick(row, ["customer name"]),
      address: pick(row, ["address"]),
      city: pick(row, ["city"]),
      completedDate: (pick(row, ["job completed date"]) || "").slice(0, 10),
      paidAmount,
      pricingAmount,
      scope: classification.scope ?? categoryToEstimateScope(classification.category),
      category: classification.category,
      windowAmount,
      addonAmount: classification.addonAmount ?? signals.addonAmount ?? "",
      amountSource: classification.amountSource ?? signals.amountSource ?? "",
      techCount: signals.techCount ?? "",
      selectOrPartial: classification.selectOrPartial ? "true" : "",
      nonWindowKeywords: (classification.keywords || []).join("; "),
      includeForPricing: classification.includeForPricing,
      durationHours: signals.durationHours ?? parseDuration(row, pick) ?? "",
      description: desc,
    };

    enriched.push(record);

    if (classification.category === "mixed_window_plus_other") buckets.mixed.push(record);
    else if (classification.category === "ambiguous") buckets.ambiguous.push(record);
    else if (classification.category === "non_window_only") buckets.excluded.push(record);
    else if (classification.category === "window_cleaning_unspecified") buckets.unspecified.push(record);
    else if (classification.includeForPricing) buckets.included.push(record);
    else buckets.excluded.push(record);
  }

  const trainingRows = [
    ...buckets.included,
    ...(includeMixed
      ? buckets.mixed.filter((r) => r.windowAmount != null && r.pricingAmount >= 50)
      : []),
    ...(includeSelect
      ? buckets.ambiguous.filter((r) => r.windowAmount != null && r.pricingAmount >= 50)
      : []),
  ].filter((r) => r.pricingAmount != null && r.pricingAmount >= 50 && r.pricingAmount <= 5000);

  const cleanHeaders = [
    "jobId",
    "customerName",
    "address",
    "city",
    "completedDate",
    "scope",
    "category",
    "pricingAmount",
    "paidAmount",
    "windowAmount",
    "addonAmount",
    "amountSource",
    "durationHours",
    "techCount",
    "selectOrPartial",
    "nonWindowKeywords",
  ];

  const fullHeaders = [...cleanHeaders, "description"];

  await fs.mkdir(outDir, { recursive: true });

  const writeBucket = async (name, items, headers = fullHeaders) => {
    const file = path.join(outDir, `customer-jobs-${name}.csv`);
    const lines = [headers.join(","), ...items.map((r) => rowToCsv(headers, r))];
    await fs.writeFile(file, lines.join("\n") + "\n");
    return { file, count: items.length };
  };

  const outputs = await Promise.all([
    writeBucket("window-clean", trainingRows, cleanHeaders),
    writeBucket("excluded", buckets.excluded),
    writeBucket("mixed", buckets.mixed),
    writeBucket("ambiguous", buckets.ambiguous),
    writeBucket("unspecified", buckets.unspecified),
  ]);

  const hcpHeader =
    "jobId,address,city,zip,sqft,bedrooms,bathrooms,stories,leadSource,scope,invoiceAmount,durationHours,jobType,completedDate,parcelFound\n";
  const hcpLines = trainingRows.map((r) => {
    const addr = parseHcpAddress(r.address, r.city);
    const dur = r.durationHours !== "" ? Number(r.durationHours).toFixed(2) : "";
    return [
      r.jobId,
      `"${addr.street.replace(/"/g, '""')}"`,
      `"${addr.city.replace(/"/g, '""')}"`,
      addr.zip ?? "",
      2000,
      3,
      2,
      2,
      "inbound",
      r.scope ?? "interior_exterior",
      r.pricingAmount.toFixed(2),
      dur,
      `"${r.category}"`,
      r.completedDate,
      "false",
    ].join(",");
  });

  const hcpFile = path.join(outDir, "customer-jobs-hcp-training.csv");
  await fs.writeFile(hcpFile, hcpHeader + hcpLines.join("\n") + "\n");

  const mixedRecovered = buckets.mixed.filter((r) => r.windowAmount != null).length;

  const report = {
    sourceFile: inputFile,
    generatedAt: new Date().toISOString(),
    totalRows: rows.length,
    categoryCounts: enriched.reduce((acc, r) => {
      acc[r.category] = (acc[r.category] || 0) + 1;
      return acc;
    }, {}),
    trainingRows: trainingRows.length,
    includeMixed,
    includeSelect,
    windowAmountOverrides,
    mixedRecovered,
    amountSourceCounts: enriched.reduce((acc, r) => {
      const k = r.amountSource || "none";
      acc[k] = (acc[k] || 0) + 1;
      return acc;
    }, {}),
    outputs: Object.fromEntries(outputs.map((o) => [path.basename(o.file), o.count])),
    hcpTrainingFile: path.basename(hcpFile),
    scopeBreakdown: trainingRows.reduce((acc, r) => {
      const k = r.scope ?? "unknown";
      acc[k] = (acc[k] || 0) + 1;
      return acc;
    }, {}),
    avgPricingByScope: ["exterior", "interior", "interior_exterior"].reduce((acc, scope) => {
      const items = trainingRows.filter((r) => r.scope === scope);
      if (!items.length) return acc;
      acc[scope] = {
        count: items.length,
        avg: Math.round((items.reduce((s, r) => s + r.pricingAmount, 0) / items.length) * 100) / 100,
        median: median(items.map((r) => r.pricingAmount)),
      };
      return acc;
    }, {}),
  };

  const reportFile = path.join(outDir, "customer-jobs-clean-report.json");
  await fs.writeFile(reportFile, `${JSON.stringify(report, null, 2)}\n`);

  console.log("\n=== Customer Jobs Clean Report ===");
  console.log(`Total rows:        ${report.totalRows}`);
  console.log(`Training rows:     ${report.trainingRows}`);
  console.log(`Window $ overrides: ${windowAmountOverrides} (from Job Techs / dash price)`);
  console.log(`Mixed recovered:   ${mixedRecovered}/${buckets.mixed.length}`);
  console.log(`Excluded:          ${buckets.excluded.length}`);
  console.log(`Ambiguous:         ${buckets.ambiguous.length}`);
  console.log("Amount sources:   ", report.amountSourceCounts);
  console.log("\nScope breakdown:", report.scopeBreakdown);
  console.log("\nAvg pricing by scope:", report.avgPricingByScope);
  console.log("\nWrote:");
  for (const o of outputs) console.log(`  ${o.file} (${o.count} rows)`);
  console.log(`  ${hcpFile} (${trainingRows.length} rows)`);
  console.log(`  ${reportFile}`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});

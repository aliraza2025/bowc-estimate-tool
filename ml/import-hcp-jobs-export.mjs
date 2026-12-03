import fs from "node:fs/promises";
import path from "node:path";
import { numberOrNull, parseCsv, pick } from "./lib/csv-utils.mjs";
import { cacheKey, enrichAddresses } from "./lib/parcel-lookup.mjs";
import { filterTrainingRow } from "./lib/hcp-export.mjs";

const root = process.cwd();
const args = process.argv.slice(2);
const skipEnrich = args.includes("--skip-enrich");
const useAll = args.includes("--all");
const customerExport = args.includes("--customer");
const inputFile =
  args.find((a) => !a.startsWith("--")) ||
  (customerExport
    ? path.join(root, "calibration", "customer-jobs-hcp-training.csv")
    : path.join(root, "calibration", "blue-ocean-window-cleaning-jobs-export.csv"));
const outputFile = path.join(root, "calibration", "hcp-completed-jobs.csv");
const cacheFile = path.join(root, "calibration", "parcel-cache.json");

const minYear = useAll ? null : 2018;

async function main() {
  const raw = await fs.readFile(inputFile, "utf8");
  const rows = parseCsv(raw);

  const candidates = rows
    .map((row) =>
      filterTrainingRow(row, pick, numberOrNull, { minYear, customerExport }),
    )
    .filter(Boolean);

  console.log(`Parsed ${rows.length} jobs → ${candidates.length} window training rows (since ${minYear ?? "all"})`);

  const uniqueAddresses = [...new Map(candidates.map((c) => [cacheKey(c), c])).values()];

  let parcelCache = {};
  if (!skipEnrich) {
    console.log(`Enriching ${uniqueAddresses.length} unique addresses via SanGIS…`);
    parcelCache = await enrichAddresses(uniqueAddresses, cacheFile, {
      concurrency: 12,
      onProgress: (done, total) => {
        if (done % 100 === 0 || done === total) {
          process.stdout.write(`\rParcel lookup: ${done}/${total}`);
        }
      },
    });
    console.log("");
  } else {
    parcelCache = JSON.parse(await fs.readFile(cacheFile, "utf8").catch(() => "{}"));
  }

  const header =
    "jobId,address,city,zip,sqft,bedrooms,bathrooms,stories,leadSource,scope,invoiceAmount,durationHours,jobType,completedDate,parcelFound\n";

  const lines = candidates.map((c) => {
    const parcel = parcelCache[cacheKey(c)] ?? {
      sqft: 2000,
      bedrooms: 3,
      bathrooms: 2,
      stories: 2,
      parcelFound: false,
    };
    const dur = c.durationHours != null ? c.durationHours.toFixed(2) : "";
    return [
      c.jobId,
      `"${c.street.replace(/"/g, '""')}"`,
      `"${c.city.replace(/"/g, '""')}"`,
      c.zip ?? "",
      parcel.sqft,
      parcel.bedrooms,
      parcel.bathrooms,
      parcel.stories,
      c.leadSource,
      c.scope,
      c.invoiceAmount.toFixed(2),
      dur,
      `"${(c.jobType ?? "").replace(/"/g, '""')}"`,
      c.completedDate?.slice(0, 10) ?? "",
      parcel.parcelFound ? "true" : "false",
    ].join(",");
  });

  await fs.writeFile(outputFile, header + lines.join("\n") + "\n");

  const withParcel = lines.filter((l) => l.endsWith("true")).length;
  const withDur = candidates.filter((c) => c.durationHours != null).length;
  console.log(`Wrote ${outputFile}`);
  console.log(`  Rows: ${candidates.length}, parcel matched: ${withParcel}, with duration: ${withDur}`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});

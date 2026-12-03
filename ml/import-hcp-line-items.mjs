import fs from "node:fs/promises";
import path from "node:path";
import { numberOrNull, parseCsv, pick } from "./lib/csv-utils.mjs";
import { cleanJobId } from "./lib/hcp-export.mjs";

const root = process.cwd();
const args = process.argv.slice(2);
const lineItemsFile =
  args.find((a) => !a.startsWith("--")) ||
  path.join(root, "calibration", "hcp-line-items.csv");
const jobsFile = path.join(root, "calibration", "blue-ocean-window-cleaning-jobs-export.csv");
const outputOverrides = path.join(root, "calibration", "hcp-window-only-amounts.json");

const WINDOW_LINE_PATTERNS = [
  /window cleaning/i,
  /exterior only window/i,
  /interior.*exterior/i,
  /inside and out/i,
];

const EXCLUDE_PATTERNS = [
  /gutter/i,
  /solar/i,
  /pressure wash/i,
  /screen repair/i,
  /skylight/i,
  /paint scrap/i,
  /credit card fee/i,
];

function isWindowLine(name) {
  const n = String(name ?? "").trim();
  if (!n) return false;
  if (EXCLUDE_PATTERNS.some((p) => p.test(n))) return false;
  return WINDOW_LINE_PATTERNS.some((p) => p.test(n));
}

async function main() {
  let lineItemsRaw;
  try {
    lineItemsRaw = await fs.readFile(lineItemsFile, "utf8");
  } catch {
    console.log(`No line items file at ${lineItemsFile}`);
    console.log("Export HCP: Reports → Service line items on jobs → save as calibration/hcp-line-items.csv");
    console.log("Skipping window-only amount filter.");
    return;
  }

  const rows = parseCsv(lineItemsRaw);
  const byJob = new Map();

  for (const row of rows) {
    const jobId = cleanJobId(
      pick(row, ["job #", "job#", "jobid", "job id"]) ?? pick(row, ["job"]),
    );
    const lineName = pick(row, [
      "service item name",
      "service name",
      "line item",
      "item name",
      "name",
    ]);
    const amount = numberOrNull(
      pick(row, ["total", "gross revenue", "amount", "line total", "price"]),
    );
    if (!jobId || amount == null) continue;
    if (!isWindowLine(lineName)) continue;

    const cur = byJob.get(jobId) ?? { windowOnly: 0, lines: [] };
    cur.windowOnly += amount;
    cur.lines.push({ name: lineName, amount });
    byJob.set(jobId, cur);
  }

  const overrides = Object.fromEntries(
    [...byJob.entries()].map(([id, v]) => [id, { windowOnlyAmount: Math.round(v.windowOnly * 100) / 100, lines: v.lines }]),
  );

  await fs.writeFile(outputOverrides, `${JSON.stringify(overrides, null, 2)}\n`);

  let jobsRaw;
  try {
    jobsRaw = await fs.readFile(jobsFile, "utf8");
  } catch {
    console.log(`Wrote ${Object.keys(overrides).length} job overrides → ${outputOverrides}`);
    return;
  }

  const jobs = parseCsv(jobsRaw);
  let replaced = 0;
  const cleaned = jobs.map((row) => {
    const jobId = cleanJobId(pick(row, ["job #"]));
    const override = overrides[jobId];
    if (!override) return row;
    const original = numberOrNull(pick(row, ["job amount"]));
    if (original && Math.abs(original - override.windowOnlyAmount) > 1) {
      replaced += 1;
      return { ...row, "job amount": String(override.windowOnlyAmount) };
    }
    return row;
  });

  const cleanedJobsFile = path.join(root, "calibration", "blue-ocean-window-cleaning-jobs-export-cleaned.csv");
  if (cleaned.length) {
    const headers = Object.keys(cleaned[0]);
    const lines = [
      headers.join(","),
      ...cleaned.map((row) =>
        headers
          .map((h) => {
            const v = row[h] ?? "";
            return String(v).includes(",") || String(v).includes('"') ? `"${String(v).replace(/"/g, '""')}"` : v;
          })
          .join(","),
      ),
    ];
    await fs.writeFile(cleanedJobsFile, lines.join("\n") + "\n");
  }

  console.log(`Window-only overrides: ${Object.keys(overrides).length} jobs`);
  console.log(`Invoice amounts adjusted: ${replaced}`);
  console.log(`Overrides → ${outputOverrides}`);
  if (replaced) console.log(`Cleaned jobs export → ${cleanedJobsFile}`);
  console.log("Re-run: npm run import:jobs && npm run train:models");
}

main().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});

/**
 * Sync correction-log.csv from saved estimates that have actualFinalPrice.
 */
import fs from "node:fs/promises";
import path from "node:path";

const root = process.cwd();
const estimatesFile = path.join(root, "data", "estimates.json");
const csvFile = path.join(root, "calibration", "correction-log.csv");

const HEADERS = [
  "id",
  "estimateId",
  "correctedAt",
  "address",
  "scope",
  "leadSource",
  "sqft",
  "bedrooms",
  "bathrooms",
  "stories",
  "predictedPrice",
  "actualFinalPrice",
  "modelVersion",
  "notes",
];

function escapeCsv(value) {
  const s = String(value ?? "");
  if (s.includes(",") || s.includes('"') || s.includes("\n")) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function rowFromEstimate(e) {
  const payload = e.payload ?? {};
  const features = payload.features ?? {};
  return [
    e.id,
    e.id,
    e.correctedAt ?? new Date().toISOString(),
    e.address ?? "",
    e.scope ?? features.scope ?? "exterior",
    e.leadSource ?? "inbound",
    e.sqft ?? features.sqft ?? 2000,
    e.bedrooms ?? features.bedrooms ?? 3,
    e.bathrooms ?? features.bathrooms ?? 2,
    e.stories ?? features.stories ?? 2,
    e.total,
    e.actualFinalPrice,
    e.modelVersion ?? "",
    e.correctionNotes ?? "",
  ]
    .map(escapeCsv)
    .join(",");
}

async function main() {
  let estimates = [];
  try {
    estimates = JSON.parse(await fs.readFile(estimatesFile, "utf8"));
  } catch {
    estimates = [];
  }

  const corrected = estimates.filter(
    (e) => e.actualFinalPrice != null && Number(e.actualFinalPrice) > 0,
  );

  let manualRows = [];
  try {
    const raw = await fs.readFile(csvFile, "utf8");
    const lines = raw.trim().split("\n");
    if (lines.length > 1) {
      manualRows = lines.slice(1).filter((line) => {
        const estimateId = line.split(",")[1]?.replace(/"/g, "");
        return !estimateId || !corrected.some((e) => e.id === estimateId);
      });
    }
  } catch {
    /* no existing file */
  }

  const lines = [
    HEADERS.join(","),
    ...corrected.map(rowFromEstimate),
    ...manualRows,
  ];
  await fs.mkdir(path.dirname(csvFile), { recursive: true });
  await fs.writeFile(csvFile, `${lines.join("\n")}\n`);
  console.log(`Correction log → ${csvFile}`);
  console.log(`  Rows from saved quotes: ${corrected.length}`);
  console.log(`  Manual rows kept: ${manualRows.length}`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});

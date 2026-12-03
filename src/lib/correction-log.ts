import fs from "node:fs/promises";
import path from "node:path";
import { dataFile } from "./data-dir";
import type { CorrectionLogRow, SavedEstimate } from "./types";

/** On Fly (DATA_DIR set): /data/correction-log.csv. Local: calibration/ for ML pipeline. */
function csvPath(): string {
  if (process.env.DATA_DIR?.trim()) {
    return dataFile("correction-log.csv");
  }
  return path.join(process.cwd(), "calibration", "correction-log.csv");
}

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
] as const;

function escapeCsv(value: string | number | undefined): string {
  const s = String(value ?? "");
  if (s.includes(",") || s.includes('"') || s.includes("\n")) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function rowToCsv(row: CorrectionLogRow): string {
  return [
    row.id,
    row.estimateId ?? "",
    row.correctedAt,
    row.address,
    row.scope,
    row.leadSource,
    row.sqft,
    row.bedrooms,
    row.bathrooms,
    row.stories,
    row.predictedPrice,
    row.actualFinalPrice,
    row.modelVersion ?? "",
    row.notes ?? "",
  ]
    .map(escapeCsv)
    .join(",");
}

export function estimateToCorrectionRow(estimate: SavedEstimate): CorrectionLogRow | null {
  if (estimate.actualFinalPrice == null || estimate.actualFinalPrice <= 0) return null;

  const payload = estimate.payload as {
    features?: {
      scope?: string;
      sqft?: number;
      bedrooms?: number;
      bathrooms?: number;
      stories?: number;
    };
  } | null;

  return {
    id: estimate.id,
    estimateId: estimate.id,
    correctedAt: estimate.correctedAt ?? new Date().toISOString(),
    address: estimate.address ?? "",
    scope: (estimate.scope ?? payload?.features?.scope ?? "exterior") as CorrectionLogRow["scope"],
    leadSource: estimate.leadSource,
    sqft: estimate.sqft ?? payload?.features?.sqft ?? 2000,
    bedrooms: estimate.bedrooms ?? payload?.features?.bedrooms ?? 3,
    bathrooms: estimate.bathrooms ?? payload?.features?.bathrooms ?? 2,
    stories: estimate.stories ?? payload?.features?.stories ?? 2,
    predictedPrice: estimate.total,
    actualFinalPrice: estimate.actualFinalPrice,
    modelVersion: estimate.modelVersion,
    notes: estimate.correctionNotes,
  };
}

export async function syncCorrectionLogFromEstimates(estimates: SavedEstimate[]): Promise<number> {
  const rows = estimates
    .map(estimateToCorrectionRow)
    .filter((r): r is CorrectionLogRow => r != null);

  const csvFile = csvPath();
  let manualLines: string[] = [];
  try {
    const raw = await fs.readFile(csvFile, "utf8");
    const lines = raw.trim().split("\n");
    const estimateIds = new Set(rows.map((r) => r.estimateId).filter(Boolean));
    manualLines = lines.slice(1).filter((line) => {
      const parts = line.match(/("([^"]|"")*"|[^,]*)/g) ?? [];
      const estimateId = (parts[1] ?? "").replace(/^"|"$/g, "").replace(/""/g, '"');
      return estimateId && !estimateIds.has(estimateId);
    });
  } catch {
    /* no file yet */
  }

  const lines = [HEADERS.join(","), ...rows.map(rowToCsv), ...manualLines];
  await fs.mkdir(path.dirname(csvFile), { recursive: true });
  await fs.writeFile(csvFile, `${lines.join("\n")}\n`);
  return rows.length;
}

export async function appendManualCorrection(row: CorrectionLogRow): Promise<void> {
  const csvFile = csvPath();
  let existing = "";
  try {
    existing = await fs.readFile(csvFile, "utf8");
  } catch {
    existing = `${HEADERS.join(",")}\n`;
  }
  const line = rowToCsv(row);
  const next = existing.endsWith("\n") ? `${existing}${line}\n` : `${existing}\n${line}\n`;
  await fs.mkdir(path.dirname(csvFile), { recursive: true });
  await fs.writeFile(csvFile, next);
}

export function correctionLogPath(): string {
  return csvPath();
}

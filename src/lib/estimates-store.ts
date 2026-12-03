import fs from "node:fs/promises";
import path from "node:path";
import { dataFile } from "./data-dir";
import { listOfficeLog, officeLogToSavedEstimate } from "./office-log-store";
import type { SavedEstimate } from "./types";

function estimatesFile(): string {
  return dataFile("estimates.json");
}

async function writeEstimates(all: SavedEstimate[]): Promise<void> {
  const file = estimatesFile();
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify(all, null, 2));
}

export async function listEstimates(): Promise<SavedEstimate[]> {
  try {
    const raw = await fs.readFile(estimatesFile(), "utf8");
    return JSON.parse(raw) as SavedEstimate[];
  } catch {
    return [];
  }
}

/**
 * Ensure every desk office-log quote exists as a SavedEstimate so Corrections
 * can enter actual prices (which then sync into correction-log.csv).
 */
export async function syncOfficeLogIntoEstimates(): Promise<number> {
  const logs = await listOfficeLog();
  const all = await listEstimates();
  const ids = new Set(all.map((e) => e.id));
  let added = 0;
  // Oldest first so newest desk quotes stay at the top after unshift.
  for (const log of [...logs].reverse()) {
    if (ids.has(log.id)) continue;
    all.unshift(officeLogToSavedEstimate(log));
    ids.add(log.id);
    added += 1;
  }
  if (added > 0) await writeEstimates(all);
  return added;
}

export async function getEstimate(id: string): Promise<SavedEstimate | null> {
  const all = await listEstimates();
  return all.find((e) => e.id === id) ?? null;
}

export async function saveEstimate(entry: SavedEstimate): Promise<void> {
  const all = await listEstimates();
  const idx = all.findIndex((e) => e.id === entry.id);
  if (idx >= 0) {
    // Keep any correction fields already set.
    all[idx] = {
      ...entry,
      actualFinalPrice: all[idx].actualFinalPrice ?? entry.actualFinalPrice,
      actualHours: all[idx].actualHours ?? entry.actualHours,
      correctedAt: all[idx].correctedAt ?? entry.correctedAt,
      correctionNotes: all[idx].correctionNotes ?? entry.correctionNotes,
      modelAppliedAt: all[idx].modelAppliedAt ?? entry.modelAppliedAt,
      correctionErrorPct: all[idx].correctionErrorPct ?? entry.correctionErrorPct,
    };
  } else {
    all.unshift(entry);
  }
  await writeEstimates(all);
}

export async function updateEstimate(
  id: string,
  patch: Partial<SavedEstimate>,
): Promise<SavedEstimate | null> {
  const all = await listEstimates();
  const idx = all.findIndex((e) => e.id === id);
  if (idx < 0) return null;

  const current = all[idx];
  const payload =
    typeof current.payload === "object" && current.payload !== null
      ? { ...(current.payload as Record<string, unknown>) }
      : {};

  if (patch.actualFinalPrice != null) {
    payload.actualFinalPrice = patch.actualFinalPrice;
  }
  if (patch.actualHours != null) {
    payload.actualHours = patch.actualHours;
  }

  const updated: SavedEstimate = {
    ...current,
    ...patch,
    payload,
  };
  all[idx] = updated;
  await writeEstimates(all);
  return updated;
}

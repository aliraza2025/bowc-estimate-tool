import fs from "node:fs/promises";
import path from "node:path";
import { dataFile } from "./data-dir";
import type { LeadSource, SavedEstimate, ServiceScope } from "./types";
import type { PropertyKind } from "./property-kind";

export type OfficeLogEntry = {
  id: string;
  createdAt: string;
  source: "office_desk";
  address: string;
  street?: string;
  city?: string;
  zip?: string;
  scope: ServiceScope;
  leadSource: LeadSource;
  propertyKind: PropertyKind;
  sqft?: number;
  bedrooms?: number;
  bathrooms?: number;
  stories?: number;
  quotedPrice: number;
  bandLow?: number;
  bandHigh?: number;
  confidenceScore?: number;
  modelVersion?: string;
  customerName?: string;
  customerPhone?: string;
  payload?: unknown;
};

function officeLogFile(): string {
  return dataFile("office-log.json");
}

export async function listOfficeLog(): Promise<OfficeLogEntry[]> {
  try {
    const raw = await fs.readFile(officeLogFile(), "utf8");
    return JSON.parse(raw) as OfficeLogEntry[];
  } catch {
    return [];
  }
}

export async function saveOfficeLogEntry(entry: OfficeLogEntry): Promise<void> {
  const all = await listOfficeLog();
  all.unshift(entry);
  const file = officeLogFile();
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, `${JSON.stringify(all, null, 2)}\n`);
}

export async function getOfficeLogEntry(id: string): Promise<OfficeLogEntry | null> {
  const all = await listOfficeLog();
  return all.find((e) => e.id === id) ?? null;
}

/** Convert a desk quote into a SavedEstimate so it appears on Corrections. */
export function officeLogToSavedEstimate(entry: OfficeLogEntry): SavedEstimate {
  const payload =
    entry.payload && typeof entry.payload === "object"
      ? entry.payload
      : {
          features: {
            scope: entry.scope,
            sqft: entry.sqft ?? 2000,
            bedrooms: entry.bedrooms ?? 3,
            bathrooms: entry.bathrooms ?? 2,
            stories: entry.stories ?? 2,
            propertyKind: entry.propertyKind,
          },
          confidenceScore: entry.confidenceScore,
          price: {
            recommended: entry.quotedPrice,
            band: { low: entry.bandLow, high: entry.bandHigh },
            modelVersion: entry.modelVersion,
          },
        };

  return {
    id: entry.id,
    createdAt: entry.createdAt,
    quoteSource: "office_desk",
    total: entry.quotedPrice,
    leadSource: entry.leadSource,
    customerName: entry.customerName,
    customerPhone: entry.customerPhone,
    address: entry.address,
    confidenceScore: entry.confidenceScore,
    modelVersion: entry.modelVersion,
    scope: entry.scope,
    sqft: entry.sqft,
    bedrooms: entry.bedrooms,
    bathrooms: entry.bathrooms,
    stories: entry.stories,
    payload,
  };
}

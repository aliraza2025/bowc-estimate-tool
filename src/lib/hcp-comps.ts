import { readJsonData } from "./json-data-cache";
import type { ServiceScope } from "./types";

type CompScope = {
  median: number;
  n: number;
  medianHours?: number | null;
  medianTechs?: number | null;
};

type RatesByScope = {
  medianTicket?: number | null;
  medianHours?: number | null;
  medianTechs?: number | null;
  dollarsPerHour?: number | null;
  avgDollarsPerHour?: number | null;
  n?: number;
  nWithHours?: number;
};

type HcpCompsFile = {
  addresses: Record<string, Partial<Record<ServiceScope, CompScope>>>;
  blend: { minVisits: number; weight: number; hoursRateWeight?: number };
  ratesByScope?: Partial<Record<ServiceScope, RatesByScope>>;
  generatedAt?: string;
  jobCount?: number;
};

function data(): HcpCompsFile | null {
  try {
    return readJsonData<HcpCompsFile>("data/hcp-job-comps.json");
  } catch {
    return null;
  }
}

function normalizeAddress(raw: string): string {
  return String(raw ?? "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/[.,#]/g, "")
    .trim();
}

function addressKeys(address: string): string[] {
  const full = normalizeAddress(address);
  if (!full) return [];
  const streetOnly = full.split(",")[0]?.trim() || full;
  return [...new Set([full, streetOnly])];
}

export type HcpCompHit = {
  price: number;
  n: number;
  source: "hcp_api";
  medianHours?: number | null;
  medianTechs?: number | null;
};

/**
 * Recent HCP API comps (from `npm run sync:hcp`).
 * Prefer exact street|city keys; fall back to street-only matches.
 */
export function hcpApiScopedPrice(
  address: string | undefined,
  scope: ServiceScope,
): HcpCompHit | null {
  if (!address) return null;
  const file = data();
  if (!file?.addresses) return null;

  const keys = addressKeys(address);
  let best: CompScope | null = null;

  for (const key of keys) {
    const entry = file.addresses[key]?.[scope];
    if (entry && entry.n >= (file.blend?.minVisits ?? 1)) {
      if (!best || entry.n > best.n) best = entry;
    }
  }

  if (!best) {
    const street = normalizeAddress(address).split(",")[0]?.trim() || "";
    if (street.length >= 8) {
      for (const [compKey, scopes] of Object.entries(file.addresses)) {
        const compStreet = compKey.split("|")[0] || compKey;
        if (compStreet === street || street.startsWith(compStreet) || compStreet.startsWith(street)) {
          const entry = scopes[scope];
          if (entry && entry.n >= (file.blend?.minVisits ?? 1)) {
            if (!best || entry.n > best.n) best = entry;
          }
        }
      }
    }
  }

  if (!best) return null;
  return {
    price: best.median,
    n: best.n,
    source: "hcp_api",
    medianHours: best.medianHours ?? null,
    medianTechs: best.medianTechs ?? null,
  };
}

export function hcpApiLookupWeight(n: number): number {
  const blend = data()?.blend;
  const base = blend?.weight ?? 0.9;
  if (n >= 4) return base;
  if (n >= 2) return Math.min(base, 0.86);
  return 0.78;
}

/** Global $/hr by scope from description-parsed durations. */
export function hcpDollarsPerHour(scope: ServiceScope): number | null {
  const rates = data()?.ratesByScope?.[scope];
  const rate = rates?.dollarsPerHour ?? rates?.avgDollarsPerHour ?? null;
  return rate != null && rate > 20 && rate < 400 ? rate : null;
}

export function hcpMedianHours(scope: ServiceScope): number | null {
  const h = data()?.ratesByScope?.[scope]?.medianHours;
  return h != null && h >= 0.5 && h <= 12 ? h : null;
}

export function hcpHoursRateWeight(): number {
  return data()?.blend?.hoursRateWeight ?? 0.35;
}

/**
 * Hours × $/hr estimate when we have predicted or median hours.
 */
export function hcpHoursRatePrice(
  scope: ServiceScope,
  hours: number | null | undefined,
): { price: number; hours: number; rate: number; source: "hours_rate" } | null {
  const rate = hcpDollarsPerHour(scope);
  const h = hours ?? hcpMedianHours(scope);
  if (rate == null || h == null) return null;
  return {
    price: Math.round(h * rate * 100) / 100,
    hours: h,
    rate,
    source: "hours_rate",
  };
}

export function hcpSyncSummary(): string | null {
  try {
    const meta = readJsonData<{
      syncedAt?: string;
      apiJobs?: number;
      compsAddresses?: number;
      withHours?: number;
      withLineItems?: boolean;
    }>("data/hcp-sync-meta.json");
    if (!meta?.syncedAt) return null;
    const extras = [
      meta.withHours != null ? `${meta.withHours} with hours` : null,
      meta.withLineItems ? "line-items" : null,
    ]
      .filter(Boolean)
      .join(", ");
    return `HCP API sync ${meta.syncedAt.slice(0, 10)} (${meta.apiJobs ?? 0} jobs, ${meta.compsAddresses ?? 0} comp addresses${extras ? `; ${extras}` : ""})`;
  } catch {
    return null;
  }
}

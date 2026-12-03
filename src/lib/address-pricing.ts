import { readJsonData } from "./json-data-cache";
import type { ServiceScope } from "./types";

type AddressScope = { median: number; n: number };

type AddressFile = {
  addresses: Record<string, Partial<Record<ServiceScope, AddressScope>>>;
  blend: { minVisits: number; weight: number };
};

function data(): AddressFile {
  return readJsonData<AddressFile>("data/address-lookup.json");
}

function normalizeAddress(raw: string): string {
  return String(raw ?? "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/[.,#]/g, "")
    .trim();
}

export function addressScopedPrice(
  address: string | undefined,
  scope: ServiceScope,
): { price: number; n: number } | null {
  if (!address) return null;
  const key = normalizeAddress(address);
  const file = data();
  const entry = file.addresses[key]?.[scope];
  if (!entry || entry.n < file.blend.minVisits) return null;
  return { price: entry.median, n: entry.n };
}

export function addressLookupWeight(n: number): number {
  const blend = data().blend;
  if (n >= 4) return blend.weight;
  if (n >= 3) return 0.88;
  return 0.82;
}

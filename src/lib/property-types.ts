const RESIDENTIAL_TYPES = new Set([
  "single family",
  "condo",
  "condominium",
  "townhouse",
  "manufactured",
  "apartment",
  "multi family",
  "duplex",
  "triplex",
  "quadplex",
]);

const NON_RESIDENTIAL_TYPES = new Set([
  "commercial",
  "office",
  "retail",
  "industrial",
  "warehouse",
  "land",
  "agricultural",
  "mixed use",
  "hospitality",
  "parking",
  "other",
]);

export function isResidentialPropertyType(propertyType?: string): boolean {
  if (!propertyType) return true;
  const normalized = propertyType.trim().toLowerCase();
  if (NON_RESIDENTIAL_TYPES.has(normalized)) return false;
  if (RESIDENTIAL_TYPES.has(normalized)) return true;
  return !normalized.includes("commercial") && !normalized.includes("industrial");
}

export function normalizeStories(floorCount?: number | null): number {
  if (!floorCount || floorCount < 1) return 2;
  return Math.min(3, Math.max(1, Math.round(floorCount)));
}

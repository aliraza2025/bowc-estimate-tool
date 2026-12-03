/** User-selected residential property kind for quoting */
export type PropertyKind = "house" | "townhome" | "condo" | "apartment";

/** @deprecated use PropertyKind */
export type HomeKind = PropertyKind;

export const PROPERTY_KIND_LABELS: Record<PropertyKind, string> = {
  house: "Single-family house",
  townhome: "Townhome / HOA",
  condo: "Condo (owned unit)",
  apartment: "Apartment (rental unit)",
};

export const PROPERTY_KIND_HINTS: Record<PropertyKind, string> = {
  house: "Detached home — full exterior window count from sqft + stories.",
  townhome: "Attached HOA unit — uses Chula Vista bid-validated pane model.",
  condo: "Owned unit in a building — fewer exterior panes than a house.",
  apartment: "Rental unit — similar to condo but slightly more shared-building discount.",
};

export function propertyKindLabel(kind: PropertyKind): string {
  return PROPERTY_KIND_LABELS[kind];
}

export function propertyTypeForKind(kind: PropertyKind): string {
  if (kind === "townhome") return "Townhome";
  if (kind === "condo") return "Condo";
  if (kind === "apartment") return "Apartment";
  return "Single Family";
}

/** Suggest property kind from assessor label when user has not picked yet */
export function suggestPropertyKindFromAssessor(propertyType?: string): PropertyKind | undefined {
  const t = (propertyType ?? "").toLowerCase();
  if (t.includes("townhome") || t.includes("town house")) return "townhome";
  if (t.includes("condo")) return "condo";
  if (t.includes("apartment") || t.includes("multi family") || t.includes("multi-family")) {
    return "apartment";
  }
  if (t.includes("single") || t.includes("house") || t.includes("residential")) return "house";
  return undefined;
}

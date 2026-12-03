import type { PropertyKind } from "./property-kind";

export type { PropertyKind };
export type HomeKind = PropertyKind;

export function propertyTypeFromLandUse(
  nucleusUseCd?: string,
  asrLandUse?: number,
  propertyKind?: PropertyKind,
): { propertyType: string; source: "assessor" | "user" | "fallback"; residential: boolean } {
  if (propertyKind === "apartment") {
    return { propertyType: "Apartment", source: "user", residential: true };
  }
  if (propertyKind === "condo") {
    return { propertyType: "Condo", source: "user", residential: true };
  }
  if (propertyKind === "townhome") {
    return { propertyType: "Townhome", source: "user", residential: true };
  }
  if (propertyKind === "house") {
    return { propertyType: "Single Family", source: "user", residential: true };
  }

  const code = (nucleusUseCd ?? "").trim();
  if (code) {
    const prefix = code.charAt(0);
    if (prefix === "1") {
      if (code.startsWith("12") || code.includes("CONDO")) {
        return { propertyType: "Condo", source: "assessor", residential: true };
      }
      return { propertyType: "Single Family", source: "assessor", residential: true };
    }
    if (prefix === "2") {
      return { propertyType: "Multi Family", source: "assessor", residential: true };
    }
    if (prefix === "3" || prefix === "4" || prefix === "5") {
      return { propertyType: "Commercial", source: "assessor", residential: false };
    }
  }

  if (asrLandUse != null) {
    if (asrLandUse >= 10 && asrLandUse < 30) {
      return { propertyType: "Single Family", source: "assessor", residential: true };
    }
    if (asrLandUse >= 30 && asrLandUse < 40) {
      return { propertyType: "Commercial", source: "assessor", residential: false };
    }
  }

  return { propertyType: "Single Family", source: "fallback", residential: true };
}

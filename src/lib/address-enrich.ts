/** Merge user-typed address parts with geocoder results */
import { geocodeSearchText, parseAddressInput } from "./address-parse";
import type { PropertyAddress } from "./types";

export function extractHouseNumber(street: string): string | undefined {
  const m = street.trim().match(/^(\d+[A-Za-z]?)\b/);
  return m?.[1];
}

/** Restore house number / city / zip from user input when geocoder drops them */
export function enrichGeocodedAddress(
  geocoded: PropertyAddress,
  userInput: string,
  cityHint?: string,
  zipHint?: string,
): PropertyAddress {
  const parsed = parseAddressInput(userInput);
  const userStreet = geocodeSearchText(parsed.street || userInput.split(",")[0]?.trim() || "");
  const userHouse = extractHouseNumber(userStreet);
  const geoHouse = extractHouseNumber(geocoded.street ?? "");

  let street = geocoded.street ?? userStreet;
  if (userHouse && !geoHouse) {
    const body = street.replace(/^\d+[A-Za-z]?\s*/, "").trim();
    street = body ? `${userHouse} ${body}` : userStreet;
  }

  const city = geocoded.city || parsed.city || cityHint;
  const zip = zipHint || parsed.zip || geocoded.zip;

  return {
    ...geocoded,
    street,
    city,
    zip,
    state: "CA",
    formatted: [street, city, "CA", zip].filter(Boolean).join(", "),
  };
}

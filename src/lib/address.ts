import type { PropertyAddress } from "./types";

export function formatAddress(address?: PropertyAddress | string): string {
  if (!address) return "";
  if (typeof address === "string") return address.trim();
  return address.formatted.trim();
}

export function composeFormattedAddress(address: PropertyAddress): string {
  const street = address.street?.trim() || address.formatted.split(",")[0]?.trim() || "";
  const line2 = [address.city?.trim(), address.state?.trim() || "CA", address.zip?.trim()]
    .filter(Boolean)
    .join(", ");
  return [street, line2].filter(Boolean).join(", ").trim();
}

export function rentCastAddressQuery(address: PropertyAddress): string {
  const parts = [
    address.street || address.formatted.split(",")[0]?.trim(),
    address.city,
    address.state,
    address.zip,
  ].filter(Boolean);
  return parts.join(", ");
}

export function isCompleteAddress(address: PropertyAddress): boolean {
  return Boolean(
    address.formatted &&
      address.city &&
      address.state &&
      (address.street || address.zip),
  );
}

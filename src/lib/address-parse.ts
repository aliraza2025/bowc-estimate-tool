/** Parse pasted or typed address strings into components */
export function parseAddressInput(text: string): {
  street: string;
  city?: string;
  zip?: string;
} {
  const trimmed = text.trim();
  if (!trimmed) return { street: "" };

  if (trimmed.includes(",")) {
    const parts = trimmed.split(",").map((p) => p.trim());
    const street = parts[0] ?? trimmed;
    const rest = parts.slice(1).join(", ");
    const zipMatch = rest.match(/\b(\d{5})(?:-\d{4})?\b/);
    const city = rest
      .replace(/\b\d{5}(?:-\d{4})?\b/g, "")
      .replace(/,?\s*(CA|California)\s*$/i, "")
      .trim();
    return {
      street,
      city: city || undefined,
      zip: zipMatch?.[1],
    };
  }

  const zipMatch = trimmed.match(/\b(\d{5})(?:-\d{4})?\b/);
  if (zipMatch) {
    const beforeZip = trimmed.slice(0, zipMatch.index).trim();
    const cityMatch = beforeZip.match(/^(.+?)\s+([A-Za-z][A-Za-z\s.'-]+)$/);
    if (cityMatch) {
      return {
        street: cityMatch[1].trim(),
        city: cityMatch[2].trim(),
        zip: zipMatch[1],
      };
    }
  }

  return { street: trimmed };
}

/** Strip unit/apt for geocoder lookup — OSM indexes by building, not unit */
export function geocodeSearchText(street: string): string {
  return street
    .replace(/\s*#\s*[\w-]+/gi, "")
    .replace(/\s*\b(apt|apartment|unit|ste|suite)\s*\.?\s*[\w-]+/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function isCaliforniaState(state?: string): boolean {
  if (!state) return true;
  const s = state.trim().toLowerCase();
  return s === "ca" || s === "california";
}

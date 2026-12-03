/**
 * Window-only line-item classification for HCP API sync.
 */

export const WINDOW_LINE_PATTERNS = [
  /window\s*clean/i,
  /exterior\s+only\s+window/i,
  /interior.*exterior/i,
  /inside\s+and\s+out/i,
  /outside\s+only/i,
  /inside\s+only/i,
];

export const EXCLUDE_LINE_PATTERNS = [
  /gutter/i,
  /solar/i,
  /pressure\s*wash/i,
  /power\s*wash/i,
  /screen\s*repair/i,
  /skylight/i,
  /paint\s*scrap/i,
  /credit\s*card\s*fee/i,
  /bird\s*barrier/i,
  /hard\s*water/i,
  /track\s*clean/i,
  /mirror/i,
];

export function isWindowLineName(name) {
  const n = String(name ?? "").trim();
  if (!n) return false;
  if (EXCLUDE_LINE_PATTERNS.some((p) => p.test(n))) return false;
  return WINDOW_LINE_PATTERNS.some((p) => p.test(n));
}

/**
 * Sum window-cleaning line dollars from HCP line_items payload.
 * Returns null if no window lines found.
 */
export function windowOnlyAmountFromLineItems(items, toDollars) {
  if (!Array.isArray(items) || !items.length) return null;
  let sum = 0;
  let matched = 0;
  const lines = [];
  for (const it of items) {
    const name = it.name || it.description || it.service_name || it.item_name || "";
    if (!isWindowLineName(name)) continue;
    const amount =
      toDollars(it.total_amount ?? it.amount ?? it.unit_price ?? it.price ?? it.total) ?? null;
    if (amount == null) continue;
    sum += amount;
    matched += 1;
    lines.push({ name, amount });
  }
  if (!matched) return null;
  return { amount: Math.round(sum * 100) / 100, lines };
}

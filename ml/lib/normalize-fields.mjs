import { numberOrNull } from "./csv-utils.mjs";

export const MIN_TRAINING_INVOICE = 100;
export const MIN_INTERIOR_INVOICE = 50;
export const MAX_SQFT = 4500;
export const MIN_SQFT = 500;

/** Minimum invoice for lookup/training — interior jobs are often $50–$99. */
export function minInvoiceForScope(scope) {
  return scope === "interior" ? MIN_INTERIOR_INVOICE : MIN_TRAINING_INVOICE;
}

export function isTrainingInvoice(amount, scope = "exterior") {
  const min = minInvoiceForScope(scope);
  return amount != null && amount >= min && amount <= 5000;
}

/** SanGIS / HCP often store 3.5 baths as "35" without a decimal. */
export function normalizeBaths(raw) {
  if (raw == null || raw === "") return 2;
  const text = String(raw).trim();
  if (text.includes(".")) {
    const f = parseFloat(text);
    return Number.isFinite(f) && f > 0 && f <= 15 ? f : 2;
  }
  const n = parseInt(text, 10);
  if (!Number.isFinite(n) || n <= 0) return 2;
  if (n >= 10 && n < 100) return n / 10;
  if (n <= 15) return n;
  return 2;
}

export function normalizeSqft(raw, fallback = 2000) {
  const n = numberOrNull(raw);
  if (n == null || n < MIN_SQFT) return fallback;
  return Math.min(MAX_SQFT, Math.round(n));
}

export function normalizeStories(raw, fallback = 2) {
  const n = numberOrNull(raw);
  if (n == null || n < 1) return fallback;
  return Math.min(3, Math.max(1, Math.round(n)));
}

export function normalizeBedrooms(raw, fallback = 3) {
  const n = numberOrNull(raw);
  if (n == null || n < 1 || n > 12) return fallback;
  return n;
}

export function normalizeTrainingRow(row, pick) {
  const sqft = normalizeSqft(pick(row, ["sqft", "squarefootage"]));
  return {
    sqft,
    bedrooms: normalizeBedrooms(pick(row, ["bedrooms", "beds"])),
    bathrooms: normalizeBaths(pick(row, ["bathrooms", "baths"])),
    stories: normalizeStories(pick(row, ["stories", "storycount", "floors"])),
  };
}

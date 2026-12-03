import type { PricebookEstimate } from "./types";

export function formatPricebookQuote(est: PricebookEstimate, customerName?: string): string {
  const lines = est.bundleItem && est.recommendedBundle && est.recommendedBundle !== "custom"
    ? [est.bundleItem]
    : est.lineItems;
  const body = lines
    .map((l) => `${l.label} — $${l.total.toFixed(2)}`)
    .join("\n");
  return [
    "Blue Ocean Window Cleaning — Phone Estimate",
    customerName ? `For: ${customerName}` : "",
    "",
    body,
    "",
    `Total: $${est.suggestedQuote.toFixed(2)}`,
    ...(est.notes?.length ? ["", ...est.notes] : []),
    "",
    "First-time customer pricing where applicable. Final pane count confirmed on site.",
    "Additional surfaces billed per pricebook at time of service.",
  ]
    .filter(Boolean)
    .join("\n");
}

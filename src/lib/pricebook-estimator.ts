import rules from "../../data/rules.json";
import { formatAddress } from "./address";
import { ADDON_GROUPS } from "./addon-catalog";
import { getItemByKind } from "./pricebook";
import { rateForScope } from "./scope-rates";
import type {
  AddonServices,
  EstimateRequest,
  LineItem,
  PaneCounts,
  PricebookEstimate,
  ServiceScope,
} from "./types";

function normalizePanes(panes: PaneCounts): PaneCounts {
  return {
    small: Math.max(0, panes.small || 0),
    medium: Math.max(0, panes.medium || 0),
    large: Math.max(0, panes.large || 0),
    skylight: Math.max(0, panes.skylight || 0),
  };
}

function toStandardSurfaces(panes: PaneCounts): number {
  const { smallPerStandard, largePerStandard } = rules.surfaceConversion;
  return (
    panes.medium +
    panes.large * largePerStandard +
    (panes.small > 0 ? Math.ceil(panes.small / smallPerStandard) : 0) +
    panes.skylight
  );
}

function paneKind(scope: EstimateRequest["scope"], size: string) {
  const scopeKey = scope === "exterior" ? "exterior" : "interior_exterior";
  return `pane_${scopeKey}_${size}`;
}

function buildWindowLineItems(panes: PaneCounts, scope: EstimateRequest["scope"]): LineItem[] {
  const lines: LineItem[] = [];
  const sizes: ("small" | "medium" | "large")[] = ["small", "medium", "large"];

  for (const size of sizes) {
    const qty = panes[size];
    if (!qty) continue;
    const item = getItemByKind(paneKind(scope, size));
    const unitPrice = item?.price ?? rateForScope(scope, size);
    lines.push({
      uuid: item?.uuid ?? `pane-${scope}-${size}`,
      label: item?.label ?? `${size} pane`,
      quantity: qty,
      unitPrice,
      total: Math.round(qty * unitPrice * 100) / 100,
      unit: "Quantity",
    });
  }

  if (panes.skylight > 0) {
    const item = getItemByKind(paneKind(scope, "skylight"));
    if (item) {
      lines.push({
        uuid: item.uuid,
        label: item.label,
        quantity: panes.skylight,
        unitPrice: item.price,
        total: Math.round(panes.skylight * item.price * 100) / 100,
        unit: item.unit,
      });
    }
  }

  return lines;
}

function catalogItem(kind: string) {
  for (const group of ADDON_GROUPS) {
    const found = group.items.find((i) => i.kind === kind);
    if (found) return found;
  }
  return undefined;
}

function lineFromKind(kind: string, quantity: number, labelOverride?: string): LineItem | null {
  if (quantity <= 0) return null;
  const pb = getItemByKind(kind);
  const cat = catalogItem(kind);
  const price = pb?.price ?? cat?.price;
  if (price == null) return null;
  const label = labelOverride ?? pb?.label ?? cat?.label ?? kind;
  const unit = pb?.unit ?? cat?.unit ?? "Quantity";
  return {
    uuid: pb?.uuid ?? kind,
    label,
    quantity,
    unitPrice: price,
    total: Math.round(quantity * price * 100) / 100,
    unit,
  };
}

function buildAddonLineItems(
  addons: AddonServices | undefined,
  stories: number,
): { lines: LineItem[]; notes: string[] } {
  const lines: LineItem[] = [];
  const notes: string[] = [];
  const q = addons?.quantities ?? {};
  const storyCount = Math.min(3, Math.max(1, stories || 1));

  if (q.gutter_package && q.gutter_package > 0) {
    const line = lineFromKind("gutter_package", 1);
    if (line) lines.push(line);
  } else if (q.gutter_linear_feet && q.gutter_linear_feet > 0) {
    const lf = q.gutter_linear_feet;
    const g = getItemByKind(`gutter_per_lf_${storyCount}`);
    if (g) {
      lines.push({
        uuid: g.uuid,
        label: g.label,
        quantity: lf,
        unitPrice: g.price,
        total: Math.round(lf * g.price * 100) / 100,
        unit: g.unit,
      });
    }
  }

  const simpleKinds = [
    "addon_screen_wash",
    "addon_screen_repair_small",
    "addon_screen_repair_medium",
    "addon_screen_repair_large",
    "addon_deep_track",
    "addon_wind_breaks",
    "addon_solar",
    "lighting_string_1story",
    "lighting_string_2story",
    "lighting_bush_small",
    "lighting_bush_medium",
    "lighting_bush_large",
    "lighting_tree_small",
    "lighting_tree_medium",
  ];

  for (const kind of simpleKinds) {
    const qty = q[kind] ?? 0;
    const line = lineFromKind(kind, qty);
    if (line) lines.push(line);
  }

  if (q.pressure_washing_site && q.pressure_washing_site > 0) {
    notes.push("Pressure washing (deck/patio): schedule on-site estimate — not included in total.");
  }

  return { lines, notes };
}

function pickBundle(std: number, leadSource: EstimateRequest["leadSource"], scope: ServiceScope) {
  const bundleLeads = new Set(["angi", "lsa"]);
  if (!bundleLeads.has(leadSource) || scope !== "exterior") {
    return { recommended: null as "50" | "100" | "custom" | null, item: null as LineItem | null };
  }
  const buf = rules.bundleBorderlineBuffer;
  if (std <= 50 + buf) {
    const item = getItemByKind("bundle_50");
    if (!item) return { recommended: null, item: null };
    return {
      recommended: "50" as const,
      item: {
        uuid: item.uuid,
        label: item.label,
        quantity: 1,
        unitPrice: item.price,
        total: item.price,
        unit: item.unit,
      },
    };
  }
  if (std <= 100 + buf) {
    const item = getItemByKind("bundle_100");
    if (!item) return { recommended: null, item: null };
    return {
      recommended: "100" as const,
      item: {
        uuid: item.uuid,
        label: item.label,
        quantity: 1,
        unitPrice: item.price,
        total: item.price,
        unit: item.unit,
      },
    };
  }
  return { recommended: "custom" as const, item: null };
}

export function estimateFromPricebook(req: EstimateRequest): PricebookEstimate {
  const panes = normalizePanes(req.panes);
  const windowItems = buildWindowLineItems(panes, req.scope);
  const { lines: addonItems, notes } = buildAddonLineItems(req.addons, req.property.stories);
  const lineItems = [...windowItems, ...addonItems];
  const alaCarteTotal = Math.round(lineItems.reduce((s, l) => s + l.total, 0) * 100) / 100;

  const stdMid = toStandardSurfaces(panes);
  const stdLow = Math.max(0, Math.round(stdMid * 0.95));
  const stdHigh = Math.round(stdMid * 1.05);
  const { recommended, item: bundleItem } = pickBundle(stdMid, req.leadSource, req.scope);
  const bundleTotal = bundleItem?.total ?? null;

  const warnings: string[] = [];
  if (windowItems.length === 0) {
    warnings.push("Enter at least one window count (small, medium, or large).");
  }
  const bench =
    req.scope === "exterior"
      ? rules.benchmarks.exteriorOnlyAvg
      : rules.benchmarks.interiorExteriorAvg;
  if (alaCarteTotal > 0 && alaCarteTotal < bench * 0.7) {
    warnings.push(`Line-item total is more than 30% below typical jobs (~$${bench}).`);
  }
  if (recommended && bundleTotal != null && bundleTotal < alaCarteTotal) {
    warnings.push(
      `Angi bundle (${recommended} surfaces, $${bundleTotal.toFixed(2)}) is less than line-item total — confirm which to quote.`,
    );
  }

  const hcpLines = lineItems
    .map((l) => `- ${l.label} x${l.quantity} @ $${l.unitPrice.toFixed(2)} = $${l.total.toFixed(2)}`)
    .join("\n");
  const hcpHandoff = [
    "HCP NEW CUSTOMER HANDOFF",
    `Customer: ${req.customerName || "(name)"}`,
    `Phone: ${req.customerPhone || "(phone)"}`,
    `Address: ${formatAddress(req.property.address) || "(address)"}`,
    `Lead: ${req.leadSource}`,
    `Scope: ${req.scope === "exterior" ? "Exterior only" : "Interior & exterior"}`,
    "",
    "Line items:",
    hcpLines || "(none)",
    ...(notes.length ? ["", "Notes:", ...notes.map((n) => `- ${n}`)] : []),
    "",
    `Total: $${alaCarteTotal.toFixed(2)}`,
    bundleItem ? `Angi bundle option: ${bundleItem.label} — $${bundleTotal?.toFixed(2)}` : "",
  ]
    .filter((line, i, arr) => !(line === "" && arr[i + 1] === ""))
    .join("\n");

  return {
    panes,
    standardSurfaces: { low: stdLow, mid: stdMid, high: stdHigh },
    lineItems,
    alaCarteTotal,
    recommendedBundle: recommended,
    bundleTotal,
    bundleItem,
    suggestedQuote: alaCarteTotal,
    warnings,
    notes,
    hcpHandoff,
  };
}

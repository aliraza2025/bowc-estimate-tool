import catalog from "../../data/addon-catalog.json";

export type AddonInputType = "quantity" | "toggle";

export interface AddonCatalogItem {
  kind: string;
  label: string;
  hint?: string;
  price?: number;
  unit?: string;
  input: AddonInputType;
  quoteOnSite?: boolean;
}

export interface AddonCatalogGroup {
  id: string;
  label: string;
  items: AddonCatalogItem[];
}

export const ADDON_GROUPS = catalog.groups as AddonCatalogGroup[];

export function formatAddonPrice(item: AddonCatalogItem): string {
  if (item.quoteOnSite) return "On-site quote";
  if (item.price == null) return "";
  const unit = item.unit === "LF" ? "/LF" : item.unit ? `/${item.unit}` : "";
  return `@ $${item.price.toFixed(2)}${unit}`;
}

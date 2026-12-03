import catalog from "../../data/new-customer-pricebook.json";

export type PricebookItem = (typeof catalog.items)[number];

export function getItemByKind(kind: string): PricebookItem | undefined {
  return catalog.items.find((i) => i.kind === kind);
}

export function getItemsByKind(kind: string): PricebookItem[] {
  return catalog.items.filter((i) => i.kind === kind);
}

export { catalog };

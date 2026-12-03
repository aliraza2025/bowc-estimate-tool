import type { ServiceScope } from "./types";

export const SCOPE_OPTIONS: {
  value: ServiceScope;
  label: string;
  rates: { size: string; price: number }[];
}[] = [
  {
    value: "exterior",
    label: "Exterior only",
    rates: [
      { size: "Small", price: 1.75 },
      { size: "Medium", price: 5.0 },
      { size: "Large", price: 10.0 },
    ],
  },
  {
    value: "interior",
    label: "Interior only",
    rates: [
      { size: "Small", price: 1.4 },
      { size: "Medium", price: 4.0 },
      { size: "Large", price: 8.0 },
    ],
  },
  {
    value: "interior_exterior",
    label: "Both",
    rates: [
      { size: "Small", price: 3.5 },
      { size: "Medium", price: 10.0 },
      { size: "Large", price: 20.0 },
    ],
  },
];

export function rateForScope(scope: ServiceScope, size: "small" | "medium" | "large"): number {
  const option = SCOPE_OPTIONS.find((o) => o.value === scope);
  const map = { small: 0, medium: 1, large: 2 } as const;
  return option?.rates[map[size]].price ?? 0;
}

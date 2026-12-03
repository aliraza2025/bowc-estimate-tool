"use client";

import { ADDON_GROUPS, formatAddonPrice, type AddonCatalogItem } from "@/lib/addon-catalog";

function FieldLabel({ children }: { children: React.ReactNode }) {
  return <span className="block text-xs font-medium text-[#66727d] mb-1">{children}</span>;
}

function AddonRow({
  item,
  value,
  onChange,
}: {
  item: AddonCatalogItem;
  value: number;
  onChange: (qty: number) => void;
}) {
  const priceLabel = formatAddonPrice(item);

  if (item.input === "toggle") {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 p-3 border border-[#cbd6df] rounded-lg bg-white">
        <label className="flex items-start gap-2 text-sm flex-1 min-w-[200px]">
          <input
            type="checkbox"
            className="mt-1"
            checked={value > 0}
            onChange={(e) => onChange(e.target.checked ? 1 : 0)}
          />
          <span>
            <span className="font-medium text-[#173b57]">{item.label}</span>
            {priceLabel && (
              <span className="block text-[#1268b3] text-xs mt-0.5">{priceLabel}</span>
            )}
            {item.hint && <span className="block text-[#66727d] text-xs mt-0.5">{item.hint}</span>}
          </span>
        </label>
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-3 p-3 border border-[#cbd6df] rounded-lg bg-white">
      <div className="flex-1 min-w-[200px]">
        <p className="text-sm font-medium text-[#173b57]">{item.label}</p>
        <p className="text-xs text-[#1268b3]">{priceLabel}</p>
        {item.hint && <p className="text-xs text-[#66727d]">{item.hint}</p>}
      </div>
      <label className="text-sm flex items-center gap-2">
        <FieldLabel>Qty</FieldLabel>
        <input
          type="number"
          min={0}
          value={value}
          onChange={(e) => onChange(Math.max(0, Number(e.target.value) || 0))}
          className="w-20 border border-[#cbd6df] rounded-lg px-2 py-1.5 text-center font-semibold"
        />
        {item.unit && <span className="text-xs text-[#66727d]">{item.unit}</span>}
      </label>
    </div>
  );
}

export default function OtherServicesPanel({
  quantities,
  onChange,
}: {
  quantities: Record<string, number>;
  onChange: (kind: string, qty: number) => void;
}) {
  return (
    <div className="space-y-4">
      {ADDON_GROUPS.map((group) => (
        <div key={group.id}>
          <h3 className="text-sm font-semibold text-[#173b57] mb-2">{group.label}</h3>
          <div className="space-y-2">
            {group.items.map((item) => (
              <AddonRow
                key={item.kind}
                item={item}
                value={quantities[item.kind] ?? 0}
                onChange={(qty) => onChange(item.kind, qty)}
              />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

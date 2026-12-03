import type { SavedEstimate, ServiceScope } from "@/lib/types";

function scopeLabel(scope?: ServiceScope): string {
  if (scope === "interior") return "Interior";
  if (scope === "interior_exterior") return "Both";
  return "Exterior";
}

function HistoryCard({ item }: { item: SavedEstimate }) {
  const hasCorrection = item.actualFinalPrice != null && item.actualFinalPrice > 0;

  return (
    <article className={`bowc-card p-4 ${hasCorrection ? "border-l-4 border-l-bowc-primary" : ""}`}>
      <div className="flex justify-between gap-3">
        <div className="min-w-0">
          <p className="font-medium text-bowc-heading truncate">{item.address || "No address"}</p>
          <p className="text-xs text-bowc-muted mt-1">
            {scopeLabel(item.scope)} · {item.sqft ?? "—"} sqft · {item.bedrooms ?? "—"}/
            {item.bathrooms ?? "—"} · {item.stories ?? "—"} story
          </p>
        </div>
        <div className="text-right shrink-0">
          {hasCorrection ? (
            <>
              <p className="text-lg font-bold text-bowc-heading">${item.actualFinalPrice!.toFixed(0)}</p>
              <p className="text-xs text-bowc-muted line-through">${item.total.toFixed(0)} predicted</p>
            </>
          ) : (
            <p className="text-lg font-bold text-bowc-heading">${item.total.toFixed(0)}</p>
          )}
        </div>
      </div>
      <p className="text-xs text-bowc-muted mt-2">
        {new Date(item.createdAt).toLocaleDateString()}
        {item.correctedAt && ` · corrected ${new Date(item.correctedAt).toLocaleDateString()}`}
      </p>
    </article>
  );
}

export default function HistoryList({ items }: { items: SavedEstimate[] }) {
  if (!items.length) {
    return <p className="text-bowc-muted">No saved quotes yet.</p>;
  }

  return (
    <div className="space-y-3">
      {items.map((item) => (
        <HistoryCard key={item.id} item={item} />
      ))}
    </div>
  );
}

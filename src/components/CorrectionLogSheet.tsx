"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { EstimatePredictionResult, SavedEstimate, ServiceScope } from "@/lib/types";

type RowStatus = "idle" | "saving" | "saved" | "applied" | "error";

type PatchResponse = SavedEstimate & {
  _meta?: { modelApplied?: boolean; modelError?: string };
};

function scopeLabel(scope?: ServiceScope): string {
  if (scope === "interior") return "Interior";
  if (scope === "interior_exterior") return "Both";
  return "Exterior";
}

function leadLabel(lead?: string): string {
  const map: Record<string, string> = {
    angi: "Angi",
    lsa: "Google LSA",
    inbound: "Inbound",
    referral: "Referral",
    other: "Other",
  };
  return map[lead ?? ""] ?? lead ?? "—";
}

function estimateContext(item: SavedEstimate) {
  const payload = item.payload as EstimatePredictionResult | undefined;
  const features = payload?.features;
  return {
    scope: item.scope ?? features?.scope,
    sqft: item.sqft ?? features?.sqft,
    bedrooms: item.bedrooms ?? features?.bedrooms,
    bathrooms: item.bathrooms ?? features?.bathrooms,
    stories: item.stories ?? features?.stories,
    confidence: item.confidenceScore ?? payload?.confidenceScore,
    modelVersion: item.modelVersion ?? payload?.price?.modelVersion,
    derivation: payload?.cost?.formula ?? [],
  };
}

const PAGE_SIZE = 10;

function errorPct(predicted: number, actual: number): number | null {
  if (!actual || actual <= 0) return null;
  return Math.round((Math.abs(predicted - actual) / actual) * 1000) / 10;
}

function pageWindow(current: number, total: number): number[] {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const pages = new Set<number>([1, total, current, current - 1, current + 1]);
  if (current <= 3) {
    pages.add(2);
    pages.add(3);
    pages.add(4);
  }
  if (current >= total - 2) {
    pages.add(total - 1);
    pages.add(total - 2);
    pages.add(total - 3);
  }
  return [...pages].filter((p) => p >= 1 && p <= total).sort((a, b) => a - b);
}

export default function CorrectionLogSheet({ initialItems }: { initialItems: SavedEstimate[] }) {
  const [items, setItems] = useState(initialItems);
  const [page, setPage] = useState(1);
  const [priceDrafts, setPriceDrafts] = useState<Record<string, string>>({});
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});
  const [rowStatus, setRowStatus] = useState<Record<string, RowStatus>>({});
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [message, setMessage] = useState("");
  const debounceRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const savingRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    const prices: Record<string, string> = {};
    const notes: Record<string, string> = {};
    const status: Record<string, RowStatus> = {};
    for (const item of initialItems) {
      prices[item.id] = item.actualFinalPrice != null ? String(item.actualFinalPrice) : "";
      notes[item.id] = item.correctionNotes ?? "";
      status[item.id] = item.modelAppliedAt ? "applied" : "idle";
    }
    setPriceDrafts(prices);
    setNoteDrafts(notes);
    setRowStatus(status);
    setItems(initialItems);
    setPage(1);
  }, [initialItems]);

  const totalPages = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageStart = (safePage - 1) * PAGE_SIZE;
  const pageItems = items.slice(pageStart, pageStart + PAGE_SIZE);
  const rangeFrom = items.length === 0 ? 0 : pageStart + 1;
  const rangeTo = Math.min(pageStart + PAGE_SIZE, items.length);

  const saveRow = useCallback(
    async (id: string, opts?: { applyModel?: boolean }) => {
      const item = items.find((i) => i.id === id);
      if (!item) return;

      const actualPrice = priceDrafts[id]?.trim();
      const notes = noteDrafts[id] ?? "";
      const actualFinalPrice = actualPrice ? Number(actualPrice) : item.actualFinalPrice;
      const priceChanged =
        actualFinalPrice != null &&
        Number.isFinite(actualFinalPrice) &&
        actualFinalPrice > 0 &&
        actualFinalPrice !== item.actualFinalPrice;
      const notesChanged = notes !== (item.correctionNotes ?? "");

      if (!priceChanged && !notesChanged) return;
      if (actualPrice && (!Number.isFinite(actualFinalPrice!) || actualFinalPrice! <= 0)) return;

      if (savingRef.current.has(id)) return;
      savingRef.current.add(id);
      setRowStatus((s) => ({ ...s, [id]: "saving" }));

      const applyModel = opts?.applyModel ?? priceChanged;

      try {
        const body: Record<string, unknown> = {
          correctionNotes: notes,
          applyModel,
        };
        if (actualFinalPrice != null && Number.isFinite(actualFinalPrice) && actualFinalPrice > 0) {
          body.actualFinalPrice = actualFinalPrice;
        }

        const res = await fetch(`/api/estimates/${id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        if (!res.ok) throw new Error("Save failed");
        const updated = (await res.json()) as PatchResponse;
        const { _meta, ...estimate } = updated;
        setItems((prev) => prev.map((i) => (i.id === id ? estimate : i)));
        if (applyModel && _meta?.modelApplied) {
          setRowStatus((s) => ({ ...s, [id]: "applied" }));
          setMessage("");
        } else if (applyModel && !_meta?.modelApplied) {
          setRowStatus((s) => ({ ...s, [id]: "error" }));
          setMessage("Saved, but model rebuild failed — edit price to retry.");
        } else {
          setRowStatus((s) => ({ ...s, [id]: "saved" }));
          setMessage("");
        }
      } catch {
        setRowStatus((s) => ({ ...s, [id]: "error" }));
        setMessage("Could not save.");
      } finally {
        savingRef.current.delete(id);
      }
    },
    [items, noteDrafts, priceDrafts],
  );

  const scheduleSave = useCallback(
    (id: string, applyModel: boolean) => {
      clearTimeout(debounceRef.current[id]);
      debounceRef.current[id] = setTimeout(() => saveRow(id, { applyModel }), applyModel ? 700 : 900);
    },
    [saveRow],
  );

  if (items.length === 0) {
    return (
      <p className="text-bowc-muted">
        No saved quotes yet. Save from the estimate tool or generate a desk quote — desk quotes sync
        here automatically for correction.
      </p>
    );
  }

  return (
    <div className="space-y-4">
      <div className="bowc-card p-4 text-sm text-bowc-slate space-y-2">
        <p className="font-semibold text-bowc-heading">How to log corrections</p>
        <p>
          Enter the <strong>should be pricing</strong> and add notes so the model can learn from real
          jobs. Good notes include:
        </p>
        <ul className="list-disc pl-5 space-y-1 text-bowc-muted">
          <li>Why the quote differed (sqft wrong, scope change, ladder/access, heavy soil, missed panes)</li>
          <li>Property details we got wrong (stories, beds, townhome vs house, HOA rules)</li>
          <li>Discounts or bundles applied (Angi $200 pkg, referral, repeat customer)</li>
          <li>Extra work included or excluded (screens, tracks, solar, gutters)</li>
          <li>Anything the CSR knew on the call that the tool did not</li>
        </ul>
        <p className="text-xs text-bowc-muted">
          Price changes auto-retrain the model. Notes save to the correction log for future training.
        </p>
      </div>

      {message && <p className="text-sm text-amber-700">{message}</p>}

      <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-bowc-muted">
        <p>
          Showing <span className="font-medium text-bowc-heading">{rangeFrom}–{rangeTo}</span> of{" "}
          <span className="font-medium text-bowc-heading">{items.length}</span> quotes
        </p>
        {totalPages > 1 && (
          <p>
            Page {safePage} of {totalPages}
          </p>
        )}
      </div>

      <div className="space-y-4">
        {pageItems.map((item) => {
          const ctx = estimateContext(item);
          const st = rowStatus[item.id];
          const actualStr = priceDrafts[item.id] ?? "";
          const actualNum = actualStr ? Number(actualStr) : item.actualFinalPrice;
          const err =
            actualNum && Number.isFinite(actualNum)
              ? errorPct(item.total, actualNum)
              : item.correctionErrorPct;
          const isOpen = expanded[item.id];

          return (
            <article key={item.id} className="bowc-card p-4 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="font-semibold text-bowc-heading truncate max-w-xl" title={item.address}>
                    {item.address || "No address"}
                  </p>
                  <p className="text-xs text-bowc-muted mt-0.5">
                    {new Date(item.createdAt).toLocaleString()} · {leadLabel(item.leadSource)}
                    {item.quoteSource === "office_desk" ? " · Desk" : ""}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2 text-xs">
                  {item.quoteSource === "office_desk" && (
                    <span className="px-2 py-1 rounded-full bg-amber-50 text-amber-900 font-medium">
                      Desk quote
                    </span>
                  )}
                  <span className="px-2 py-1 rounded-full bg-bowc-tint text-bowc-primary-dark font-medium">
                    {scopeLabel(ctx.scope)}
                  </span>
                  {ctx.confidence != null && (
                    <span className="px-2 py-1 rounded-full bg-bowc-page text-bowc-muted">
                      {ctx.confidence}% conf
                    </span>
                  )}
                  {st === "saving" && <span className="text-bowc-muted">Saving…</span>}
                  {st === "applied" && <span className="text-green-700 font-medium">Model updated ✓</span>}
                  {st === "saved" && <span className="text-bowc-primary-dark">Notes saved</span>}
                  {st === "error" && <span className="text-red-600">Save error</span>}
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2 text-sm">
                <div className="bg-bowc-page rounded-lg px-2 py-1.5">
                  <p className="text-xs text-bowc-muted">Sqft</p>
                  <p className="font-medium">{ctx.sqft?.toLocaleString() ?? "—"}</p>
                </div>
                <div className="bg-bowc-page rounded-lg px-2 py-1.5">
                  <p className="text-xs text-bowc-muted">Beds</p>
                  <p className="font-medium">{ctx.bedrooms ?? "—"}</p>
                </div>
                <div className="bg-bowc-page rounded-lg px-2 py-1.5">
                  <p className="text-xs text-bowc-muted">Baths</p>
                  <p className="font-medium">{ctx.bathrooms ?? "—"}</p>
                </div>
                <div className="bg-bowc-page rounded-lg px-2 py-1.5">
                  <p className="text-xs text-bowc-muted">Stories</p>
                  <p className="font-medium">{ctx.stories ?? "—"}</p>
                </div>
                <div className="bg-bowc-page rounded-lg px-2 py-1.5">
                  <p className="text-xs text-bowc-muted">Predicted</p>
                  <p className="font-semibold text-bowc-heading">${item.total.toFixed(0)}</p>
                </div>
                <div className="bg-bowc-page rounded-lg px-2 py-1.5">
                  <p className="text-xs text-bowc-muted">Error</p>
                  <p className="font-medium">{err != null ? `${err}%` : "—"}</p>
                </div>
              </div>

              <div className="grid sm:grid-cols-[1fr_auto] gap-3 items-end">
                <label className="block">
                  <span className="block text-sm font-medium text-bowc-heading mb-1">Should be pricing</span>
                  <input
                    type="number"
                    min={1}
                    step={1}
                    placeholder="e.g. 325"
                    value={priceDrafts[item.id] ?? ""}
                    onChange={(e) => {
                      setPriceDrafts((d) => ({ ...d, [item.id]: e.target.value }));
                      scheduleSave(item.id, true);
                    }}
                    onBlur={() => {
                      clearTimeout(debounceRef.current[item.id]);
                      void saveRow(item.id, { applyModel: true });
                    }}
                    className="bowc-input text-lg font-semibold max-w-xs"
                  />
                </label>
                {ctx.modelVersion && (
                  <p className="text-xs text-bowc-muted pb-2">Model: {ctx.modelVersion}</p>
                )}
              </div>

              <label className="block">
                <span className="block text-sm font-medium text-bowc-heading mb-1">Correction notes</span>
                <textarea
                  rows={4}
                  placeholder="Why was the actual price different? e.g. 'Assessor sqft was 3200 but house is ~2200', 'Customer only wanted front windows', '2-story ladder add-on discussed', 'Matched Angi $200 promo'…"
                  value={noteDrafts[item.id] ?? ""}
                  onChange={(e) => {
                    setNoteDrafts((d) => ({ ...d, [item.id]: e.target.value }));
                    scheduleSave(item.id, false);
                  }}
                  onBlur={() => {
                    clearTimeout(debounceRef.current[item.id]);
                    void saveRow(item.id, { applyModel: false });
                  }}
                  className="bowc-input bowc-textarea resize-y min-h-[5rem]"
                />
              </label>

              {ctx.derivation.length > 0 && (
                <div>
                  <button
                    type="button"
                    className="text-sm text-bowc-primary-dark font-medium underline"
                    onClick={() => setExpanded((e) => ({ ...e, [item.id]: !isOpen }))}
                  >
                    {isOpen ? "Hide" : "Show"} how the quote was derived
                  </button>
                  {isOpen && (
                    <ul className="mt-2 text-xs text-bowc-muted space-y-1 list-disc pl-4">
                      {ctx.derivation.map((line) => (
                        <li key={line}>{line}</li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              {item.modelAppliedAt && (
                <p className="text-xs text-bowc-muted">
                  Model last applied {new Date(item.modelAppliedAt).toLocaleString()}
                </p>
              )}
            </article>
          );
        })}
      </div>

      {totalPages > 1 && (
        <nav
          className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-bowc-border"
          aria-label="Corrections pagination"
        >
          <button
            type="button"
            className="bowc-btn-secondary text-sm disabled:opacity-40"
            disabled={safePage <= 1}
            onClick={() => setPage((p) => Math.max(1, Math.min(p, totalPages) - 1))}
          >
            Previous
          </button>
          <div className="flex flex-wrap items-center gap-1">
            {pageWindow(safePage, totalPages).map((p, idx, arr) => {
              const prev = arr[idx - 1];
              const showEllipsis = prev != null && p - prev > 1;
              return (
                <span key={p} className="flex items-center gap-1">
                  {showEllipsis && <span className="px-1 text-bowc-muted">…</span>}
                  <button
                    type="button"
                    aria-current={p === safePage ? "page" : undefined}
                    className={
                      p === safePage
                        ? "min-w-9 h-9 px-2 rounded-md bg-bowc-primary text-white text-sm font-medium"
                        : "min-w-9 h-9 px-2 rounded-md text-sm text-bowc-heading hover:bg-bowc-page"
                    }
                    onClick={() => setPage(p)}
                  >
                    {p}
                  </button>
                </span>
              );
            })}
          </div>
          <button
            type="button"
            className="bowc-btn-secondary text-sm disabled:opacity-40"
            disabled={safePage >= totalPages}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
          >
            Next
          </button>
        </nav>
      )}
    </div>
  );
}

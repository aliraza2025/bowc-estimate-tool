import type { EstimatePredictionResult } from "@/lib/types";

export default function QuoteDerivationPanel({
  prediction,
}: {
  prediction: EstimatePredictionResult;
}) {
  const lines = prediction.cost.formula;
  const caution = prediction.warnings.filter(
    (w) => !w.startsWith("HCP-calibrated") && !lines.includes(w),
  );

  return (
    <div className="bowc-derivation-panel" role="status" aria-live="polite">
      <p className="bowc-derivation-title">How this quote was derived</p>
      <ul className="bowc-derivation-list">
        {lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      {caution.length > 0 && (
        <div className="bowc-derivation-notes">
          <p className="bowc-derivation-notes-title">Notes</p>
          <ul className="bowc-derivation-list">
            {caution.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

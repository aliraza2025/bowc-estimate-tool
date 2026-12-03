import fs from "node:fs/promises";
import path from "node:path";

const root = process.cwd();
const estimatesFile = path.join(root, "data", "estimates.json");
const outputFile = path.join(root, "data", "weekly-calibration-report.json");

function avg(values) {
  return values.length ? values.reduce((s, v) => s + v, 0) / values.length : 0;
}

function pct(numerator, denominator) {
  if (!denominator) return 0;
  return (numerator / denominator) * 100;
}

async function main() {
  const raw = await fs.readFile(estimatesFile, "utf8");
  const estimates = JSON.parse(raw);
  const modelQuotes = estimates.filter((e) => e.quoteSource === "ml" && e.payload);

  const priceAbsErrors = [];
  const hourAbsErrors = [];
  let underbooked = 0;
  let overbooked = 0;
  let withActualHours = 0;
  let withActualPrice = 0;

  for (const q of modelQuotes) {
    const payload = q.payload ?? {};
    const actualPrice = Number(payload.actualFinalPrice);
    const predictedPrice = Number(payload.price?.recommended);
    if (Number.isFinite(actualPrice) && Number.isFinite(predictedPrice)) {
      withActualPrice += 1;
      priceAbsErrors.push(Math.abs(actualPrice - predictedPrice));
    }

    const actualHours = Number(payload.actualHours);
    const predictedHours = Number(q.predictedHours ?? payload.duration?.hours);
    if (Number.isFinite(actualHours) && Number.isFinite(predictedHours)) {
      withActualHours += 1;
      const err = actualHours - predictedHours;
      hourAbsErrors.push(Math.abs(err));
      if (err > 0.25) underbooked += 1;
      if (err < -0.25) overbooked += 1;
    }
  }

  const report = {
    generatedAt: new Date().toISOString(),
    totalSavedEstimates: estimates.length,
    modeledEstimates: modelQuotes.length,
    metrics: {
      priceMae: Number(avg(priceAbsErrors).toFixed(2)),
      durationMaeHours: Number(avg(hourAbsErrors).toFixed(2)),
      underbookedPct: Number(pct(underbooked, withActualHours).toFixed(1)),
      overbookedPct: Number(pct(overbooked, withActualHours).toFixed(1)),
    },
    coverage: {
      withActualPrice,
      withActualHours,
    },
    notes: [
      "Add payload.actualFinalPrice and payload.actualHours after job completion for stronger calibration metrics.",
      "Use this report weekly to decide whether to retrain ml/train-models.mjs.",
    ],
  };

  await fs.writeFile(outputFile, `${JSON.stringify(report, null, 2)}\n`);
  console.log(`Weekly calibration report written to ${outputFile}`);
  console.log(JSON.stringify(report.metrics));
}

main().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});

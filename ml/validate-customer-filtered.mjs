import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { numberOrNull, parseCsv, pick } from "./lib/csv-utils.mjs";

const root = process.cwd();

function metrics(items) {
  if (!items.length) return null;
  const abs = items.map((i) => Math.abs(i.pred - i.actual));
  const pct = items.map((i) => (Math.abs(i.pred - i.actual) / i.actual) * 100);
  return {
    n: items.length,
    mae: abs.reduce((a, b) => a + b, 0) / abs.length,
    mape: pct.reduce((a, b) => a + b, 0) / pct.length,
    within10: (pct.filter((p) => p <= 10).length / pct.length) * 100,
    within25: (pct.filter((p) => p <= 25).length / pct.length) * 100,
  };
}

async function main() {
  const { predictEstimate } = await import(pathToFileURL(path.join(root, "src/lib/predictor.ts")).href);
  const rows = parseCsv(await fs.readFile(path.join(root, "calibration/customer-jobs-hcp-training-enriched.csv"), "utf8"));
  const all = [];

  for (const row of rows) {
    const actual = numberOrNull(pick(row, ["invoiceamount"]));
    if (!actual || actual < 50) continue;
    const sqft = numberOrNull(pick(row, ["sqft"])) ?? 2000;
    if (sqft > 15000) continue;
    const scope = pick(row, ["scope"]);
    const pred = predictEstimate({
      property: {
        sqft,
        stories: numberOrNull(pick(row, ["stories"])) ?? 2,
        bedrooms: 3,
        bathrooms: 2,
        propertyType: "Single Family",
      },
      leadSource: "inbound",
      scope,
      parcelFound: pick(row, ["parcelfound"]) === "true",
    }).price.recommended;
    all.push({ actual, pred, scope });
  }

  const bands = [
    ["Filtered all (sqft ≤ 15k)", all],
    ["Sweet spot $150–$500", all.filter((i) => i.actual >= 150 && i.actual <= 500)],
    ["Exterior $200–$450", all.filter((i) => i.scope === "exterior" && i.actual >= 200 && i.actual <= 450)],
    ["I&E $250–$450", all.filter((i) => i.scope === "interior_exterior" && i.actual >= 250 && i.actual <= 450)],
  ];

  console.log("FILTERED LIVE PREDICTOR ACCURACY\n");
  for (const [label, items] of bands) {
    const m = metrics(items);
    if (!m) continue;
    console.log(
      `${label}: n=${m.n} MAE=$${m.mae.toFixed(2)} MAPE=${m.mape.toFixed(1)}% within±10%=${m.within10.toFixed(1)}% within±25%=${m.within25.toFixed(1)}%`,
    );
  }
}

main();

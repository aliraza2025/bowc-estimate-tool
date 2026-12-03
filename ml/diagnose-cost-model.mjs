import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { numberOrNull, parseCsv, pick } from "./lib/csv-utils.mjs";

const root = process.cwd();

function bucket(actual) {
  if (actual < 200) return "<$200";
  if (actual < 250) return "$200-249";
  if (actual < 500) return "$250-499";
  if (actual < 800) return "$500-799";
  return "$800+";
}

async function main() {
  const { predictEstimate } = await import(
    pathToFileURL(path.join(root, "src/lib/predictor.ts")).href
  );
  const rows = parseCsv(await fs.readFile(path.join(root, "calibration", "hcp-completed-jobs.csv"), "utf8")).filter(
    (r) => pick(r, ["scope"]) === "exterior",
  );

  const buckets = {};
  const sqftKnown = { n: 0, mae: 0, within10: 0 };
  const sqftDefault = { n: 0, mae: 0, within10: 0 };
  const over = { n: 0, under: 0, exact: 0 };
  let totalErr = 0;

  for (const row of rows) {
    const actual = numberOrNull(pick(row, ["invoiceamount"]));
    if (!actual) continue;
    const rawSqft = numberOrNull(pick(row, ["sqft"]));
    const sqft = rawSqft ?? 2000;
    const isDefault = rawSqft == null || rawSqft === 2000;

    const res = predictEstimate({
      property: {
        sqft,
        stories: numberOrNull(pick(row, ["stories"])) ?? 2,
        bedrooms: numberOrNull(pick(row, ["bedrooms"])) ?? 3,
        bathrooms: numberOrNull(pick(row, ["bathrooms"])) ?? 2,
      },
      leadSource: pick(row, ["leadsource"]) || "inbound",
      scope: "exterior",
    });

    const pred = res.price.recommended;
    const err = pred - actual;
    const abs = Math.abs(err);
    totalErr += abs;

    if (err > 5) over.n += 1;
    else if (err < -5) over.under += 1;
    else over.exact += 1;

    const b = bucket(actual);
    buckets[b] = buckets[b] || { n: 0, mae: 0, within10: 0 };
    buckets[b].n += 1;
    buckets[b].mae += abs;
    if (abs / actual <= 0.1) buckets[b].within10 += 1;

    const tgt = isDefault ? sqftDefault : sqftKnown;
    tgt.n += 1;
    tgt.mae += abs;
    if (abs / actual <= 0.1) tgt.within10 += 1;
  }

  console.log("COST MODEL DIAGNOSTIC\n");
  console.log(`Exterior jobs tested: ${rows.length}`);
  console.log(`Mean abs error: $${(totalErr / rows.length).toFixed(2)}`);
  console.log(`Bias: over-predict ${over.n} · under-predict ${over.under} · within $5 ${over.exact}`);

  console.log("\nBy invoice bucket:");
  for (const k of ["<$200", "$200-249", "$250-499", "$500-799", "$800+"]) {
    const v = buckets[k];
    if (!v) continue;
    console.log(
      `  ${k.padEnd(10)} n=${String(v.n).padStart(4)}  MAE=$${(v.mae / v.n).toFixed(0).padStart(3)}  ±10%=${((v.within10 / v.n) * 100).toFixed(0)}%`,
    );
  }

  console.log("\nSqft data quality:");
  for (const [label, tgt] of [
    ["Known/non-default sqft", sqftKnown],
    ["Default 2000 sqft", sqftDefault],
  ]) {
    if (!tgt.n) continue;
    console.log(
      `  ${label}: n=${tgt.n}  MAE=$${(tgt.mae / tgt.n).toFixed(0)}  ±10%=${((tgt.within10 / tgt.n) * 100).toFixed(0)}%`,
    );
  }

  const examples = [
    { label: "Plan example", sqft: 1600, beds: 3, baths: 2 },
    { label: "Townhome HOA", sqft: 1292, beds: 3, baths: 2, kind: "townhome" },
    { label: "Small condo", sqft: 900, beds: 2, baths: 1, kind: "condo" },
    { label: "Large house", sqft: 3200, beds: 5, baths: 4 },
  ];

  console.log("\nLive quote samples:");
  for (const ex of examples) {
    const ext = predictEstimate({
      property: { sqft: ex.sqft, stories: 2, bedrooms: ex.beds, bathrooms: ex.baths },
      leadSource: "inbound",
      scope: "exterior",
      propertyKind: ex.kind ?? "house",
    });
    const ie = predictEstimate({
      property: ext.property,
      leadSource: "inbound",
      scope: "interior_exterior",
      propertyKind: ex.kind ?? "house",
    });
    console.log(
      `  ${ex.label}: ext $${ext.price.recommended.toFixed(0)} (${ext.price.band.low.toFixed(0)}–${ext.price.band.high.toFixed(0)}) · I&E $${ie.price.recommended.toFixed(0)}`,
    );
  }
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});

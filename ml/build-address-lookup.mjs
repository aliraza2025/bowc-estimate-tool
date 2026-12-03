/**
 * Build address → median price lookup for repeat customers.
 * Output: data/address-lookup.json
 */
import fs from "node:fs/promises";
import path from "node:path";
import { numberOrNull, parseCsv, pick } from "./lib/csv-utils.mjs";
import { isTrainingInvoice } from "./lib/normalize-fields.mjs";

const root = process.cwd();
const inputFile =
  process.argv[2] || path.join(root, "calibration", "customer-jobs-hcp-training-enriched.csv");
const outputFile = path.join(root, "data", "address-lookup.json");

function normalizeAddress(raw) {
  return String(raw ?? "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/[.,#]/g, "")
    .trim();
}

function median(arr) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

async function loadCorrectionRows() {
  const correctionFile = path.join(root, "calibration", "correction-log.csv");
  try {
    return parseCsv(await fs.readFile(correctionFile, "utf8"));
  } catch {
    return [];
  }
}

async function main() {
  const rows = parseCsv(await fs.readFile(inputFile, "utf8"));
  const corrections = await loadCorrectionRows();
  const buckets = {};
  let correctionAddresses = 0;

  for (const row of rows) {
    const scope = pick(row, ["scope"]);
    if (!["exterior", "interior", "interior_exterior"].includes(scope)) continue;
    const amount = numberOrNull(pick(row, ["invoiceamount"]));
    if (!isTrainingInvoice(amount)) continue;
    const address = normalizeAddress(pick(row, ["address", "serviceaddress", "street"]));
    if (!address || address.length < 8) continue;
    const key = `${address}|${scope}`;
    if (!buckets[key]) buckets[key] = [];
    buckets[key].push(amount);
  }

  for (const row of corrections) {
    const scope = pick(row, ["scope"]);
    if (!["exterior", "interior", "interior_exterior"].includes(scope)) continue;
    const amount = numberOrNull(pick(row, ["actualfinalprice"]));
    if (!isTrainingInvoice(amount)) continue;
    const address = normalizeAddress(pick(row, ["address"]));
    if (!address || address.length < 8) continue;
    const key = `${address}|${scope}`;
    if (!buckets[key]) buckets[key] = [];
    buckets[key].push(amount, amount);
    correctionAddresses += 1;
  }

  const addresses = {};
  for (const [key, amounts] of Object.entries(buckets)) {
    if (amounts.length < 2) continue;
    const [address, scope] = key.split("|");
    if (!addresses[address]) addresses[address] = {};
    addresses[address][scope] = {
      median: Math.round(median(amounts) * 100) / 100,
      n: amounts.length,
    };
  }

  const artifact = {
    generatedAt: new Date().toISOString(),
    sourceFile: path.basename(inputFile),
    addressCount: Object.keys(addresses).length,
    addresses,
    blend: { minVisits: 2, weight: 0.92 },
  };

  await fs.writeFile(outputFile, `${JSON.stringify(artifact, null, 2)}\n`);
  console.log(`Address lookup → ${outputFile}`);
  console.log(`  Repeat addresses: ${artifact.addressCount}`);
  if (correctionAddresses) console.log(`  Correction addresses merged: ${correctionAddresses}`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});

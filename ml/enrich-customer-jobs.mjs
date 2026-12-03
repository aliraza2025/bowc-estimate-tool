import fs from "node:fs/promises";
import path from "node:path";
import { numberOrNull, parseCsv, pick } from "./lib/csv-utils.mjs";
import {
  normalizeBaths,
  normalizeBedrooms,
  normalizeSqft,
  normalizeStories,
} from "./lib/normalize-fields.mjs";

const root = process.cwd();
const customerFile = path.join(root, "calibration", "customer-jobs-hcp-training.csv");
const fullFile = path.join(root, "calibration", "hcp-completed-jobs.csv");
const outputFile = path.join(root, "calibration", "customer-jobs-hcp-training-enriched.csv");

function keyAddr(row) {
  return `${pick(row, ["address"]).toLowerCase()}|${pick(row, ["city"]).toLowerCase()}`;
}

function normalizeRowFields(row) {
  const sqft = normalizeSqft(pick(row, ["sqft"]));
  return {
    sqft,
    bedrooms: normalizeBedrooms(pick(row, ["bedrooms"])),
    bathrooms: normalizeBaths(pick(row, ["bathrooms"])),
    stories: normalizeStories(pick(row, ["stories"])),
  };
}

async function main() {
  const [customerRaw, fullRaw] = await Promise.all([
    fs.readFile(customerFile, "utf8"),
    fs.readFile(fullFile, "utf8"),
  ]);

  const customer = parseCsv(customerRaw);
  const full = parseCsv(fullRaw);

  const byJobId = new Map(full.map((r) => [pick(r, ["jobid"]).toLowerCase(), r]));
  const byAddr = new Map();
  for (const r of full) {
    const k = keyAddr(r);
    if (!byAddr.has(k) || pick(r, ["parcelfound"]) === "true") byAddr.set(k, r);
  }

  let jobHit = 0;
  let addrHit = 0;
  let parcelHit = 0;
  let bathsFixed = 0;

  const enriched = customer.map((row) => {
    const jobId = pick(row, ["jobid"]).toLowerCase();
    const match = byJobId.get(jobId) ?? byAddr.get(keyAddr(row));
    let merged = { ...row };
    if (match) {
      if (byJobId.has(jobId)) jobHit += 1;
      else addrHit += 1;
      const parcelFound = pick(match, ["parcelfound"]) === "true";
      if (parcelFound) parcelHit += 1;
      merged = {
        ...row,
        sqft: pick(match, ["sqft"]) || pick(row, ["sqft"]),
        bedrooms: pick(match, ["bedrooms"]) || pick(row, ["bedrooms"]),
        bathrooms: pick(match, ["bathrooms"]) || pick(row, ["bathrooms"]),
        stories: pick(match, ["stories"]) || pick(row, ["stories"]),
        leadsource: pick(match, ["leadsource"]) || pick(row, ["leadsource"]),
        parcelfound: parcelFound ? "true" : pick(row, ["parcelfound"]),
        zip: pick(match, ["zip"]) || pick(row, ["zip"]),
      };
    }

    const beforeBath = numberOrNull(pick(merged, ["bathrooms"]));
    const norm = normalizeRowFields(merged);
    if (beforeBath != null && beforeBath > 10 && norm.bathrooms <= 10) bathsFixed += 1;

    return { ...merged, ...norm };
  });

  const header =
    "jobId,address,city,zip,sqft,bedrooms,bathrooms,stories,leadSource,scope,invoiceAmount,durationHours,jobType,completedDate,parcelFound\n";
  const lines = enriched.map((r) => {
    const dur = pick(r, ["durationhours"]);
    return [
      pick(r, ["jobid"]),
      `"${pick(r, ["address"]).replace(/"/g, '""')}"`,
      `"${pick(r, ["city"]).replace(/"/g, '""')}"`,
      pick(r, ["zip"]) ?? "",
      r.sqft,
      r.bedrooms,
      r.bathrooms,
      r.stories,
      pick(r, ["leadsource"]),
      pick(r, ["scope"]),
      numberOrNull(pick(r, ["invoiceamount"]))?.toFixed(2) ?? "",
      dur ? Number(dur).toFixed(2) : "",
      `"${pick(r, ["jobtype"]).replace(/"/g, '""')}"`,
      pick(r, ["completeddate"]),
      pick(r, ["parcelfound"]),
    ].join(",");
  });

  await fs.writeFile(outputFile, header + lines.join("\n") + "\n");

  const defaultSqft = enriched.filter((r) => r.sqft === 2000).length;
  const badBaths = enriched.filter((r) => r.bathrooms > 10).length;

  console.log(`Enriched ${enriched.length} customer jobs → ${outputFile}`);
  console.log(`  Matched by jobId: ${jobHit}`);
  console.log(`  Matched by address: ${addrHit}`);
  console.log(`  Parcel found: ${parcelHit} (${((parcelHit / enriched.length) * 100).toFixed(1)}%)`);
  console.log(`  Baths normalized (was >10): ${bathsFixed}`);
  console.log(`  Default sqft 2000: ${defaultSqft} (${((defaultSqft / enriched.length) * 100).toFixed(1)}%)`);
  console.log(`  Bad baths remaining: ${badBaths}`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});

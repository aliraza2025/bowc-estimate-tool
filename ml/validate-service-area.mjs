/**
 * Validate address + parcel coverage for the 18-city service area.
 * Tests parcel lookup directly (fast) and geocode+parcel (sample).
 */
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseCsv, pick } from "./lib/csv-utils.mjs";

const root = process.cwd();

const SERVICE_AREA = [
  { region: "Coastal North", cities: ["Carlsbad", "Encinitas", "Oceanside", "Solana Beach", "Del Mar"] },
  { region: "Inland North", cities: ["Escondido", "San Marcos", "Vista", "Poway"] },
  { region: "Central & Metro", cities: ["San Diego", "La Mesa", "Lemon Grove", "Santee", "La Jolla"] },
  { region: "South Bay", cities: ["Chula Vista", "Coronado", "Imperial Beach", "National City"] },
];

async function main() {
  const { lookupSanDiegoParcel } = await import(
    pathToFileURL(path.join(root, "src/lib/sandiego-parcels.ts")).href
  );
  const { searchAddressSuggestions } = await import(
    pathToFileURL(path.join(root, "src/lib/address-search.ts")).href
  );

  const rows = parseCsv(await fs.readFile(path.join(root, "calibration/hcp-completed-jobs.csv"), "utf8"));
  const citySet = new Set(SERVICE_AREA.flatMap((r) => r.cities.map((c) => c.toLowerCase())));

  console.log("SERVICE AREA PARCEL VALIDATION (HCP known addresses)\n");

  const report = { regions: [], total: { parcel: 0, geoParcel: 0, n: 0 } };

  for (const { region, cities } of SERVICE_AREA) {
    console.log(`── ${region} ──`);
    const regionStats = { region, cities: [] };

    for (const city of cities) {
      const jobs = rows.filter(
        (r) => (pick(r, ["city"]) ?? "").toLowerCase() === city.toLowerCase() && pick(r, ["parcelfound"]) === "true",
      );
      const fallbackAddr =
        city === "Poway"
          ? [{ address: "13325 Civic Center Dr", zip: "92064" }, { address: "15936 Ranch Hollow Rd", zip: "92064" }]
          : [];
      const sample = [
        ...jobs.slice(0, 20),
        ...fallbackAddr.map((f) => ({ address: f.address, zip: f.zip, parcelfound: "true", city })),
      ].slice(0, 20);
      let parcelOk = 0;
      let geoParcelOk = 0;

      for (const row of sample) {
        const addr = row.address;
        const zip = row.zip;
        const direct = await lookupSanDiegoParcel({
          formatted: `${addr}, ${city}, CA ${zip}`,
          street: addr,
          city,
          zip,
          state: "CA",
        });
        if (direct.found) parcelOk++;

        const geo = await searchAddressSuggestions(addr, city, zip);
        if (geo[0]?.address) {
          const p = await lookupSanDiegoParcel(geo[0].address);
          if (p.found) geoParcelOk++;
        }
      }

      const n = sample.length;
      const pct = n ? ((parcelOk / n) * 100).toFixed(0) : "n/a";
      const geoPct = n ? ((geoParcelOk / n) * 100).toFixed(0) : "n/a";
      console.log(
        `  ${city.padEnd(16)} parcel ${parcelOk}/${n} (${pct}%)  geocode+parcel ${geoParcelOk}/${n} (${geoPct}%)`,
      );
      regionStats.cities.push({ city, parcelOk, geoParcelOk, n });
      report.total.parcel += parcelOk;
      report.total.geoParcel += geoParcelOk;
      report.total.n += n;
    }
    report.regions.push(regionStats);
    console.log("");
  }

  const overall = report.total.n
    ? ((report.total.parcel / report.total.n) * 100).toFixed(1)
    : "0";
  const geoOverall = report.total.n
    ? ((report.total.geoParcel / report.total.n) * 100).toFixed(1)
    : "0";
  console.log(`OVERALL: direct parcel ${report.total.parcel}/${report.total.n} (${overall}%)`);
  console.log(`OVERALL: geocode+parcel ${report.total.geoParcel}/${report.total.n} (${geoOverall}%)`);

  await fs.writeFile(
    path.join(root, "data", "service-area-report.json"),
    JSON.stringify({ generatedAt: new Date().toISOString(), ...report }, null, 2),
  );
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});

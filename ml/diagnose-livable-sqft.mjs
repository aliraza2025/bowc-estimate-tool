/**
 * Diagnostic: TOTAL_LVG_AREA (livable) vs USABLE_SQ_FEET (lot) for tracking jobs,
 * plus quote accuracy under both selection policies.
 *
 * Usage: node ml/diagnose-livable-sqft.mjs
 */
import fs from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";
import { numberOrNull, parseCsv, pick } from "./lib/csv-utils.mjs";

const root = process.cwd();
const require = createRequire(import.meta.url);
const outPath = path.join(root, "calibration", "livable-sqft-diagnostic.json");

const PARCELS_QUERY_URL =
  "https://webmaps.sandiego.gov/arcgis/rest/services/GeocoderMerged/MapServer/1/query";

function median(arr) {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function mae(arr) {
  if (!arr.length) return null;
  return arr.reduce((a, b) => a + b, 0) / arr.length;
}

function ape(pred, actual) {
  if (!actual) return null;
  return Math.abs(pred - actual) / actual;
}

function parseNum(raw) {
  if (raw == null || raw === "") return null;
  const n = typeof raw === "number" ? raw : Number(String(raw).replace(/[,$]/g, ""));
  return Number.isFinite(n) && n > 0 ? n : null;
}

function escapeArcGisLiteral(s) {
  return String(s).replace(/'/g, "''");
}

function parseStreet(streetLine) {
  const m = String(streetLine ?? "").trim().match(/^(\d+)\s+(.+)$/);
  if (!m) return { houseNumber: null, token: null };
  const token = m[2].split(/\s+/).find((t) => t.length > 2 && !/^(n|s|e|w|ne|nw|se|sw)$/i.test(t));
  return { houseNumber: Number(m[1]), token: token?.replace(/[^a-zA-Z]/g, "") ?? null };
}

async function queryParcel(where) {
  const params = new URLSearchParams({
    f: "json",
    where,
    outFields:
      "USABLE_SQ_FEET,TOTAL_LVG_AREA,BEDROOMS,BATHS,SITUS_ADDRESS,SITUS_STREET,SITUS_COMMUNITY,SITUS_ZIP",
    returnGeometry: "false",
    resultRecordCount: "8",
  });
  const res = await fetch(`${PARCELS_QUERY_URL}?${params}`);
  if (!res.ok) return [];
  const json = await res.json();
  return (json.features ?? []).map((f) => f.attributes ?? {});
}

async function lookupParcelFields(address, city, zip) {
  const { houseNumber, token } = parseStreet(address);
  if (houseNumber == null) return null;
  const strategies = [];
  if (token && zip) {
    strategies.push(
      `SITUS_ADDRESS = ${houseNumber} AND SITUS_STREET LIKE '%${escapeArcGisLiteral(token)}%' AND SITUS_ZIP LIKE '${escapeArcGisLiteral(String(zip).slice(0, 5))}%'`,
    );
  }
  if (token) {
    strategies.push(
      `SITUS_ADDRESS = ${houseNumber} AND SITUS_STREET LIKE '%${escapeArcGisLiteral(token)}%'`,
    );
  }
  strategies.push(`SITUS_ADDRESS = ${houseNumber}` + (zip ? ` AND SITUS_ZIP LIKE '${escapeArcGisLiteral(String(zip).slice(0, 5))}%'` : ""));

  for (const where of strategies) {
    const rows = await queryParcel(where);
    if (!rows.length) continue;
    // Prefer a row that has TOTAL_LVG_AREA
    const best =
      rows.find((r) => parseNum(r.TOTAL_LVG_AREA)) ??
      rows.find((r) => parseNum(r.USABLE_SQ_FEET)) ??
      rows[0];
    return {
      usable: parseNum(best.USABLE_SQ_FEET),
      livable: parseNum(best.TOTAL_LVG_AREA),
      bedrooms: parseNum(best.BEDROOMS),
      baths: parseNum(best.BATHS),
      situsStreet: best.SITUS_STREET,
      situsZip: best.SITUS_ZIP,
      matches: rows.length,
    };
  }
  return null;
}

/** Policy: NEW = livable first; OLD = usable first */
function selectSqft(usable, livable, policy) {
  if (policy === "livable_first") return livable ?? usable ?? null;
  return usable ?? livable ?? null;
}

async function main() {
  const cleanPath = path.join(root, "calibration", "job-tracking-clean.csv");
  const clean = parseCsv(await fs.readFile(cleanPath, "utf8"));

  // Dynamic import TS predictor via tsx when available; fallback: spawn later.
  let predictEstimate;
  try {
    ({ predictEstimate } = await import("../src/lib/predictor.ts"));
  } catch {
    // run under tsx
  }

  const rows = [];
  for (const row of clean) {
    const jobId = pick(row, ["jobid"]);
    const paid = numberOrNull(pick(row, ["invoiceamount"]));
    const scope = pick(row, ["scope"]);
    const storedSqft = numberOrNull(pick(row, ["sqft"]));
    const address = pick(row, ["address"]);
    const city = pick(row, ["city"]);
    const zip = pick(row, ["zip"]);
    const bedroomsStored = numberOrNull(pick(row, ["bedrooms"])) ?? 3;
    const bathsStored = numberOrNull(pick(row, ["bathrooms"])) ?? 2;
    const stories = numberOrNull(pick(row, ["stories"])) ?? 2;

    const parcel = await lookupParcelFields(address, city, zip);
    const usable = parcel?.usable ?? null;
    const livable = parcel?.livable ?? null;
    const sqftOld = selectSqft(usable, livable, "usable_first") ?? storedSqft;
    const sqftNew = selectSqft(usable, livable, "livable_first") ?? storedSqft;
    const ratio = usable && livable ? livable / usable : null;
    const changed = sqftOld != null && sqftNew != null && sqftOld !== sqftNew;

    const beds = parcel?.bedrooms ?? bedroomsStored;
    let baths = parcel?.baths ?? bathsStored;
    if (baths >= 10 && baths < 100) baths = baths / 10;

    async function quoteWithSqft(sqft) {
      if (!predictEstimate || sqft == null || paid == null) return null;
      const result = predictEstimate({
        property: {
          sqft,
          bedrooms: beds,
          bathrooms: baths,
          stories,
          propertyType: "Single Family",
          address: {
            street: address,
            city,
            zip,
            formatted: `${address}, ${city}, CA ${zip}`,
          },
        },
        leadSource: pick(row, ["leadsource"]) || "inbound",
        scope,
        propertyKind: "house",
        parcelFound: Boolean(livable || usable),
        userProvidedSqft: false,
        serviceAddress: `${address}, ${city}`,
      });
      return {
        recommended: result.price.recommended,
        exterior: result.scopePrices.exterior,
        both: result.scopePrices.both,
        featuresSqft: result.features.sqft,
      };
    }

    const quoteOld = await quoteWithSqft(sqftOld);
    const quoteNew = await quoteWithSqft(sqftNew);

    rows.push({
      jobId,
      scope,
      paid,
      address: `${address}, ${city}`,
      storedSqft,
      usable,
      livable,
      sqftOldPolicy: sqftOld,
      sqftNewPolicy: sqftNew,
      livableVsUsableRatio: ratio != null ? Math.round(ratio * 1000) / 1000 : null,
      sqftChangedByPolicy: changed,
      parcelMatched: Boolean(parcel),
      quoteOld: quoteOld?.recommended ?? null,
      quoteNew: quoteNew?.recommended ?? null,
      errOldPct:
        quoteOld && paid ? Math.round(ape(quoteOld.recommended, paid) * 1000) / 10 : null,
      errNewPct:
        quoteNew && paid ? Math.round(ape(quoteNew.recommended, paid) * 1000) / 10 : null,
      absErrOld: quoteOld && paid ? Math.abs(quoteOld.recommended - paid) : null,
      absErrNew: quoteNew && paid ? Math.abs(quoteNew.recommended - paid) : null,
      signedErrNew: quoteNew && paid ? quoteNew.recommended - paid : null,
      notes:
        !livable && usable
          ? "no_livable_fallback_usable"
          : livable && usable && livable < usable * 0.5
            ? "livable_much_smaller_than_lot"
            : livable && !usable
              ? "livable_only"
              : null,
    });

    process.stdout.write(".");
  }
  process.stdout.write("\n");

  const withQuotes = rows.filter((r) => r.quoteNew != null && r.paid != null);
  const summary = {
    generatedAt: new Date().toISOString(),
    change:
      "inferSqft now prefers TOTAL_LVG_AREA (livable/build) over USABLE_SQ_FEET (lot/usable land)",
    n: rows.length,
    parcelMatched: rows.filter((r) => r.parcelMatched).length,
    bothFieldsPresent: rows.filter((r) => r.usable != null && r.livable != null).length,
    sqftChangedByPolicy: rows.filter((r) => r.sqftChangedByPolicy).length,
    medianUsable: median(rows.map((r) => r.usable).filter(Boolean)),
    medianLivable: median(rows.map((r) => r.livable).filter(Boolean)),
    medianStoredSqft: median(rows.map((r) => r.storedSqft).filter(Boolean)),
    oldPolicy: {
      mae: mae(withQuotes.map((r) => r.absErrOld).filter((x) => x != null)),
      mape: mae(withQuotes.map((r) => r.errOldPct).filter((x) => x != null)),
      within25: withQuotes.filter((r) => r.errOldPct != null && r.errOldPct <= 25).length / withQuotes.length,
      bias: mae(withQuotes.map((r) => (r.quoteOld ?? 0) - (r.paid ?? 0))),
    },
    newPolicy: {
      mae: mae(withQuotes.map((r) => r.absErrNew).filter((x) => x != null)),
      mape: mae(withQuotes.map((r) => r.errNewPct).filter((x) => x != null)),
      within25: withQuotes.filter((r) => r.errNewPct != null && r.errNewPct <= 25).length / withQuotes.length,
      bias: mae(withQuotes.map((r) => r.signedErrNew).filter((x) => x != null)),
    },
    rows,
  };

  // bias should be mean signed, not mae of signed
  summary.oldPolicy.bias =
    withQuotes.reduce((s, r) => s + ((r.quoteOld ?? 0) - (r.paid ?? 0)), 0) / (withQuotes.length || 1);
  summary.newPolicy.bias =
    withQuotes.reduce((s, r) => s + (r.signedErrNew ?? 0), 0) / (withQuotes.length || 1);

  await fs.writeFile(outPath, `${JSON.stringify(summary, null, 2)}\n`);
  console.log(JSON.stringify({
    change: summary.change,
    n: summary.n,
    parcelMatched: summary.parcelMatched,
    bothFieldsPresent: summary.bothFieldsPresent,
    sqftChangedByPolicy: summary.sqftChangedByPolicy,
    medianUsable: summary.medianUsable,
    medianLivable: summary.medianLivable,
    oldPolicy: {
      mae: Math.round(summary.oldPolicy.mae),
      mape: Math.round(summary.oldPolicy.mape * 10) / 10,
      within25: Math.round(summary.oldPolicy.within25 * 1000) / 10,
      bias: Math.round(summary.oldPolicy.bias),
    },
    newPolicy: {
      mae: Math.round(summary.newPolicy.mae),
      mape: Math.round(summary.newPolicy.mape * 10) / 10,
      within25: Math.round(summary.newPolicy.within25 * 1000) / 10,
      bias: Math.round(summary.newPolicy.bias),
    },
    outPath,
  }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});

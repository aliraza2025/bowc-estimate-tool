/**
 * Pull completed HCP jobs via Public API and merge into the estimate-tool
 * calibration export used by clean → enrich → train.
 *
 * Usage:
 *   node ml/sync-hcp-api.mjs
 *   node ml/sync-hcp-api.mjs --days=120
 *   node ml/sync-hcp-api.mjs --since=2025-01-01 --with-line-items
 *   node ml/sync-hcp-api.mjs --max-pages=5 --dry-run
 *   node ml/sync-hcp-api.mjs --comps-only   # rebuild comps from existing export
 *
 * Requires HOUSECALL_PRO_API_KEY in .env.local (unless --comps-only)
 */

import fs from "node:fs/promises";
import path from "node:path";
import { parseCsv, pick, numberOrNull } from "./lib/csv-utils.mjs";
import { cleanJobId, parseHcpAddress, classifyScope } from "./lib/hcp-export.mjs";
import { classifyJobDescription } from "./lib/window-job-filter.mjs";
import {
  parseDescriptionSignals,
  median,
  avg,
} from "./lib/description-signals.mjs";
import { windowOnlyAmountFromLineItems } from "./lib/window-line-items.mjs";
import {
  createHcpClient,
  fetchAllJobs,
  formatCustomerName,
  formatServiceAddress,
  jobCompletedAt,
  jobDescriptionWithTags,
  jobPaidAmount,
  loadHcpEnv,
  toDollars,
} from "./lib/hcp-api.mjs";

const root = process.cwd();
loadHcpEnv(root);

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const withLineItems = args.includes("--with-line-items");
const replace = args.includes("--replace");
const compsOnly = args.includes("--comps-only");
const maxPagesArg = args.find((a) => a.startsWith("--max-pages="));
const daysArg = args.find((a) => a.startsWith("--days="));
const sinceArg = args.find((a) => a.startsWith("--since="));
const maxPages = maxPagesArg ? Number(maxPagesArg.split("=")[1]) : 500;

const exportFile = path.join(root, "calibration", "customer-jobs-export.csv");
const rawCacheFile = path.join(root, "calibration", "hcp-api-jobs-cache.json");
const compsFile = path.join(root, "data", "hcp-job-comps.json");
const syncMetaFile = path.join(root, "data", "hcp-sync-meta.json");
const signalsCacheFile = path.join(root, "calibration", "hcp-job-signals.json");

const EXPORT_HEADERS = [
  "Job #",
  "Job description",
  "Customer name",
  "Address",
  "City",
  "Job completed date",
  "Paid amount",
];

function csvEscape(v) {
  const s = String(v ?? "");
  return s.includes(",") || s.includes('"') || s.includes("\n") || s.includes("\r")
    ? `"${s.replace(/"/g, '""')}"`
    : s;
}

function parseSince() {
  if (sinceArg) return sinceArg.split("=")[1];
  const days = daysArg ? Number(daysArg.split("=")[1]) : 180;
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

function normalizeAddressKey(street, city) {
  const streetKey = String(street || "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/[.,#]/g, "")
    .trim();
  const cityKey = String(city || "")
    .toLowerCase()
    .trim();
  return { streetKey, cityKey, fullKey: cityKey ? `${streetKey}|${cityKey}` : streetKey };
}

function toExportRow(job, description, pricingAmount) {
  const addr = formatServiceAddress(job.address);
  const completed = jobCompletedAt(job);
  const paid = pricingAmount ?? jobPaidAmount(job);
  const streetLine = [addr.street, addr.zip].filter(Boolean).join(", ");
  return {
    "job #": String(job.invoice_number || job.id || ""),
    "job description": description,
    "customer name": formatCustomerName(job.customer),
    address: streetLine || addr.street,
    city: addr.city,
    "job completed date": completed ? String(completed).slice(0, 10) : "",
    "paid amount": paid != null ? String(paid) : "",
  };
}

async function loadExistingExport() {
  try {
    const raw = await fs.readFile(exportFile, "utf8");
    return parseCsv(raw);
  } catch {
    return [];
  }
}

function descriptionForClassify(desc) {
  // HCP sync appends "Line items: …" — keep that out of window-cleaner filters.
  return String(desc || "")
    .split("\n")
    .filter((line) => !/^Line items:/i.test(line.trim()))
    .join("\n");
}

/**
 * Build address comps with median $, hours, techs + global $/hr by scope.
 */
export function buildComps(rows, signalsByJobId = {}) {
  /** @type {Record<string, Partial<Record<string, any>>>} */
  const addresses = {};
  /** @type {Record<string, { prices: number[]; hours: number[]; techs: number[]; rates: number[] }>} */
  const scopeAgg = {
    exterior: { prices: [], hours: [], techs: [], rates: [] },
    interior: { prices: [], hours: [], techs: [], rates: [] },
    interior_exterior: { prices: [], hours: [], techs: [], rates: [] },
  };
  let kept = 0;
  let withHours = 0;
  let withTechs = 0;

  for (const row of rows) {
    const rawDesc = pick(row, ["job description"]) || "";
    const desc = descriptionForClassify(rawDesc);
    const classified = classifyJobDescription(desc);
    const jobId = cleanJobId(pick(row, ["job #"]));
    const cached = signalsByJobId[jobId] || {};

    const scope = classified.scope || classifyScope({ ...row, "job description": desc }, pick);
    if (!scope || scope === "other" || !scopeAgg[scope]) continue;

    // Prefer API window-only line total for bundled jobs; then text extract; then paid.
    let paid =
      cached.windowOnlyAmount ??
      classified.windowAmount ??
      numberOrNull(pick(row, ["paid amount"]));

    const isPure = classified.includeForPricing && classified.category !== "mixed_window_plus_other";
    const isMixedRecoverable =
      classified.category === "mixed_window_plus_other" &&
      paid != null &&
      paid >= 50 &&
      (cached.windowOnlyAmount != null || classified.windowAmount != null);

    if (!isPure && !isMixedRecoverable) continue;
    if (paid == null || paid < 50 || paid > 5000) continue;

    const signals = parseDescriptionSignals(desc);
    const durationHours = cached.durationHours ?? signals.durationHours;
    const techCount = cached.techCount ?? signals.techCount;
    const multiStructure = cached.multiStructure ?? signals.multiStructure;

    const addr = parseHcpAddress(pick(row, ["address"]), pick(row, ["city"]));
    const { streetKey, fullKey } = normalizeAddressKey(addr.street, addr.city);
    if (!streetKey) continue;

    const sample = {
      price: paid,
      hours: durationHours,
      techs: techCount,
      multiStructure: Boolean(multiStructure),
    };

    for (const key of new Set([streetKey, fullKey].filter(Boolean))) {
      if (!addresses[key]) addresses[key] = {};
      if (!addresses[key][scope]) {
        addresses[key][scope] = {
          median: 0,
          n: 0,
          medianHours: null,
          medianTechs: null,
          samples: [],
        };
      }
      addresses[key][scope].samples.push(sample);
    }

    scopeAgg[scope].prices.push(paid);
    if (durationHours != null) {
      scopeAgg[scope].hours.push(durationHours);
      scopeAgg[scope].rates.push(paid / durationHours);
      withHours += 1;
    }
    if (techCount != null) {
      scopeAgg[scope].techs.push(techCount);
      withTechs += 1;
    }
    kept += 1;
  }

  for (const scopes of Object.values(addresses)) {
    for (const entry of Object.values(scopes)) {
      const samples = entry.samples;
      const prices = samples.map((s) => s.price);
      const hours = samples.map((s) => s.hours).filter((h) => h != null);
      const techs = samples.map((s) => s.techs).filter((t) => t != null);
      entry.median = median(prices);
      entry.n = prices.length;
      entry.medianHours = median(hours);
      entry.medianTechs = median(techs);
      delete entry.samples;
    }
  }

  const ratesByScope = {};
  for (const [scope, agg] of Object.entries(scopeAgg)) {
    ratesByScope[scope] = {
      medianTicket: median(agg.prices),
      medianHours: median(agg.hours),
      medianTechs: median(agg.techs),
      dollarsPerHour: median(agg.rates) ?? avg(agg.rates),
      avgDollarsPerHour: avg(agg.rates),
      n: agg.prices.length,
      nWithHours: agg.hours.length,
    };
  }

  return {
    generatedAt: new Date().toISOString(),
    source: "housecall-pro-api",
    jobCount: kept,
    addressCount: Object.keys(addresses).length,
    withHours,
    withTechs,
    blend: { minVisits: 1, weight: 0.9, hoursRateWeight: 0.35 },
    ratesByScope,
    addresses,
  };
}

async function maybeAttachLineItems(client, jobs) {
  if (!withLineItems) return { names: new Map(), windowOnly: new Map() };
  const names = new Map();
  const windowOnly = new Map();
  let i = 0;
  for (const job of jobs) {
    i += 1;
    if (!job?.id) continue;
    try {
      const payload = await client.listJobLineItems(job.id);
      const items = payload?.line_items || payload?.items || payload?.data || [];
      const itemNames = items
        .map((it) => it.name || it.description || it.service_name || "")
        .filter(Boolean);
      names.set(job.id, itemNames);
      const win = windowOnlyAmountFromLineItems(items, toDollars);
      if (win) windowOnly.set(job.id, win);
    } catch {
      // Line items are optional enrichment.
    }
    if (i % 25 === 0) process.stdout.write(`\rLine items: ${i}/${jobs.length}`);
  }
  if (jobs.length) process.stdout.write("\n");
  return { names, windowOnly };
}

async function writeCompsFromExport(signalsByJobId = {}) {
  const rows = await loadExistingExport();
  const comps = buildComps(rows, signalsByJobId);
  await fs.mkdir(path.dirname(compsFile), { recursive: true });
  await fs.writeFile(compsFile, JSON.stringify(comps, null, 2) + "\n");
  console.log(`Comps addresses: ${comps.addressCount} (${comps.jobCount} priced window jobs)`);
  console.log(`  with hours: ${comps.withHours}, with techs: ${comps.withTechs}`);
  console.log("  ratesByScope:", comps.ratesByScope);
  return comps;
}

async function main() {
  if (compsOnly) {
    console.log("Rebuilding comps from existing export (no API call)…");
    let signals = {};
    try {
      signals = JSON.parse(await fs.readFile(signalsCacheFile, "utf8"));
    } catch {
      signals = {};
    }
    const comps = await writeCompsFromExport(signals);
    if (!dryRun) {
      await fs.writeFile(
        syncMetaFile,
        JSON.stringify(
          {
            syncedAt: new Date().toISOString(),
            compsOnly: true,
            compsAddresses: comps.addressCount,
            jobCount: comps.jobCount,
            withHours: comps.withHours,
            withTechs: comps.withTechs,
          },
          null,
          2,
        ) + "\n",
      );
    }
    console.log(`Wrote ${compsFile}`);
    return;
  }

  const since = parseSince();
  console.log(`HCP sync starting (completed jobs since ${since}${withLineItems ? ", +line items" : ""})…`);

  const client = createHcpClient({ cwd: root });
  const jobs = await fetchAllJobs(client, {
    maxPages,
    query: {
      work_status: ["completed"],
      scheduled_start_min: `${since}T00:00:00Z`,
    },
    onPage: (page, count, total) => {
      process.stdout.write(`\r  jobs page ${page} (+${count}, total ${total})`);
    },
  });
  process.stdout.write("\n");

  const byId = new Map();
  for (const job of jobs) {
    if (job?.id) byId.set(job.id, job);
  }
  const uniqueJobs = [...byId.values()].filter((job) => {
    const completed = jobCompletedAt(job);
    if (!completed) return true;
    return String(completed).slice(0, 10) >= since;
  });

  console.log(`Fetched ${uniqueJobs.length} unique completed jobs since ${since}`);

  const { names: lineItemNames, windowOnly } = await maybeAttachLineItems(client, uniqueJobs);

  const signalsByJobId = {};
  const apiRows = uniqueJobs.map((job) => {
    const itemNames = lineItemNames.get(job.id) || [];
    const description = jobDescriptionWithTags(job, itemNames);
    const signals = parseDescriptionSignals(description, job);
    const invoice = String(job.invoice_number || job.id || "");
    if (invoice) {
      signalsByJobId[cleanJobId(invoice)] = {
        ...signals,
        hcpId: job.id,
        windowOnlyAmount: windowOnly.get(job.id)?.amount ?? null,
      };
    }

    const winAmt = windowOnly.get(job.id)?.amount;
    const paid = jobPaidAmount(job);
    // Prefer window-only line total when it differs (bundled jobs).
    const pricing =
      winAmt != null && paid != null && Math.abs(winAmt - paid) > 1 ? winAmt : (winAmt ?? paid);

    return toExportRow(job, description, pricing);
  });

  await fs.mkdir(path.dirname(rawCacheFile), { recursive: true });
  if (!dryRun) {
    await fs.writeFile(
      rawCacheFile,
      JSON.stringify(
        {
          syncedAt: new Date().toISOString(),
          since,
          count: uniqueJobs.length,
          withLineItems,
          jobs: uniqueJobs,
        },
        null,
        2,
      ) + "\n",
    );
    await fs.writeFile(signalsCacheFile, JSON.stringify(signalsByJobId, null, 2) + "\n");
  }

  const existing = replace ? [] : await loadExistingExport();
  const merged = new Map();
  for (const row of existing) {
    const id = cleanJobId(pick(row, ["job #"]));
    if (id) merged.set(id, row);
  }
  let upserted = 0;
  let windowOnlyAdjusted = 0;
  for (const row of apiRows) {
    const id = cleanJobId(row["job #"]);
    if (!id) continue;
    const prev = merged.get(id);
    if (!prev) upserted += 1;
    if (signalsByJobId[id]?.windowOnlyAmount != null) windowOnlyAdjusted += 1;
    merged.set(id, { ...prev, ...row });
  }

  const outRows = [...merged.values()].sort((a, b) => {
    const da = pick(a, ["job completed date"]) || "";
    const db = pick(b, ["job completed date"]) || "";
    return db.localeCompare(da);
  });

  const lines = [
    EXPORT_HEADERS.join(","),
    ...outRows.map((row) =>
      EXPORT_HEADERS.map((h) => csvEscape(pick(row, [h.toLowerCase()]))).join(","),
    ),
  ];

  const comps = buildComps(outRows, signalsByJobId);

  console.log(`Export rows: ${outRows.length} (upserted/new from API: ${upserted})`);
  console.log(`Window-only line adjustments: ${windowOnlyAdjusted}`);
  console.log(`Comps addresses: ${comps.addressCount} (${comps.jobCount} priced window jobs)`);
  console.log(`  with hours: ${comps.withHours}, with techs: ${comps.withTechs}`);
  console.log("  ratesByScope:", comps.ratesByScope);

  if (dryRun) {
    console.log("Dry run — no files written.");
    console.log("Sample API row:", apiRows[0]);
    return;
  }

  await fs.writeFile(exportFile, lines.join("\n") + "\n");
  await fs.mkdir(path.dirname(compsFile), { recursive: true });
  await fs.writeFile(compsFile, JSON.stringify(comps, null, 2) + "\n");
  await fs.writeFile(
    syncMetaFile,
    JSON.stringify(
      {
        syncedAt: new Date().toISOString(),
        since,
        apiJobs: uniqueJobs.length,
        exportRows: outRows.length,
        upserted,
        compsAddresses: comps.addressCount,
        withLineItems,
        windowOnlyAdjusted,
        withHours: comps.withHours,
        withTechs: comps.withTechs,
      },
      null,
      2,
    ) + "\n",
  );

  console.log(`Wrote ${exportFile}`);
  console.log(`Wrote ${compsFile}`);
  console.log(`Wrote ${signalsCacheFile}`);
  console.log(`Wrote ${syncMetaFile}`);
  console.log("\nNext:");
  console.log("  npm run pipeline:customer-jobs");
  console.log("Or one shot: npm run pipeline:hcp-api");
}

main().catch((err) => {
  console.error(err);
  if (err?.body) console.error(JSON.stringify(err.body, null, 2));
  process.exitCode = 1;
});

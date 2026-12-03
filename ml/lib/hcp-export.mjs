/** Shared parsers for HCP jobs export CSV */

import {
  classifyJobDescription,
  hasWindowCleaning,
} from "./window-job-filter.mjs";
import { parseDurationFromText, parseTechCountFromText } from "./description-signals.mjs";

export function cleanJobId(raw) {
  const s = String(raw ?? "").replace(/^="?/, "").replace(/"$/, "").trim();
  return s;
}

export function parseHcpAddress(address, city) {
  const full = String(address ?? "").trim();
  const zipMatch = full.match(/\b(\d{5})(?:-\d{4})?\b/);
  const zip = zipMatch?.[1];
  const street = full.split(",")[0]?.trim() || full;
  const cityName = String(city ?? "").trim() || full.split(",")[1]?.trim() || "";
  return { street, city: cityName, zip, formatted: [street, cityName, "CA", zip].filter(Boolean).join(", ") };
}

export function classifyScope(row, pick) {
  const desc = pick(row, ["job description"]) || "";
  const jobType = pick(row, ["job type"]) || "";
  const classified = classifyJobDescription([desc, jobType].filter(Boolean).join("\n"));
  if (classified.scope) return classified.scope;

  const blob = [jobType, desc].join(" ").toLowerCase();
  if (/outside only|exterior only|outside\)/.test(blob) && !/inside and out|inside only|interior/.test(blob)) {
    return "exterior";
  }
  if (/inside only/.test(blob) && /window/i.test(blob)) return "interior";
  if (/inside and out|interior.*exterior|in and out|inside & out/.test(blob)) return "interior_exterior";
  if (/window cleaning/.test(blob)) return "interior_exterior";
  return "other";
}

export function isWindowJob(row, pick) {
  const desc = pick(row, ["job description"]) || "";
  const jobType = pick(row, ["job type"]) || "";
  const blob = [jobType, desc].join("\n");
  const classified = classifyJobDescription(blob);
  if (classified.includeForPricing) return true;
  if (classified.category === "window_cleaning_unspecified") return true;
  return hasWindowCleaning(blob);
}

export function parseDuration(row, pick) {
  const desc = pick(row, ["job description"]) || "";
  return parseDurationFromText(desc);
}

export function parseTechCount(row, pick) {
  const desc = pick(row, ["job description"]) || "";
  return parseTechCountFromText(desc);
}

export function parseLeadSource(row, pick) {
  const tags = (pick(row, ["job tags"]) || "").toLowerCase();
  if (tags.includes("angi")) return "angi";
  if (tags.includes("lsa") || tags.includes("google")) return "lsa";
  if (tags.includes("referral")) return "referral";
  return "inbound";
}

export function filterTrainingRow(row, pick, numberOrNull, options = {}) {
  const { minYear = null, requireDuration = false, customerExport = false } = options;
  const status = (pick(row, ["job status"]) || "").toLowerCase();
  if (!customerExport && status && status !== "completed") return null;

  const desc = pick(row, ["job description"]) || "";
  const classified = classifyJobDescription(desc);
  if (classified.category === "non_window_only" || classified.category === "ambiguous") return null;
  if (classified.category === "mixed_window_plus_other" && !classified.includeForPricing) return null;
  if (!isWindowJob(row, pick)) return null;

  const scope = classifyScope(row, pick);
  if (scope === "other") return null;

  const completed = pick(row, ["job completed date"]) || "";
  if (minYear && completed && completed.slice(0, 4) < String(minYear)) return null;

  const paidAmount = numberOrNull(pick(row, ["paid amount"]));
  const jobAmount = numberOrNull(pick(row, ["job amount"]));
  const amount =
    classified.category === "mixed_window_plus_other" && classified.windowAmount != null
      ? classified.windowAmount
      : paidAmount ?? jobAmount;
  if (amount == null || amount < 50 || amount > 5000) return null;

  const duration = parseDuration(row, pick);
  if (requireDuration && (!duration || duration < 0.5 || duration > 16)) return null;

  const addr = parseHcpAddress(pick(row, ["address"]), pick(row, ["city"]));
  if (!addr.street) return null;

  return {
    jobId: cleanJobId(pick(row, ["job #"])),
    ...addr,
    scope,
    leadSource: parseLeadSource(row, pick),
    invoiceAmount: amount,
    durationHours: duration ?? null,
    jobType: pick(row, ["job type"]),
    completedDate: completed,
  };
}

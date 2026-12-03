/**
 * Housecall Pro Public API client (MAX/XL API key).
 * Docs: https://docs.housecallpro.com/
 * Auth: Authorization: Token <api_key> (default) or Bearer.
 */

import fs from "node:fs";
import path from "node:path";

const DEFAULT_BASE = "https://api.housecallpro.com";

export function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return;
  const text = fs.readFileSync(filePath, "utf8");
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] == null || process.env[key] === "") {
      process.env[key] = value;
    }
  }
}

export function loadHcpEnv(cwd = process.cwd()) {
  loadEnvFile(path.join(cwd, ".env.local"));
  loadEnvFile(path.join(cwd, ".env"));
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

export class HcpApiError extends Error {
  constructor(message, status, body) {
    super(message);
    this.name = "HcpApiError";
    this.status = status;
    this.body = body;
  }
}

export function createHcpClient(options = {}) {
  loadHcpEnv(options.cwd);
  const apiKey = options.apiKey || process.env.HOUSECALL_PRO_API_KEY || process.env.HCP_API_KEY;
  if (!apiKey) {
    throw new Error(
      "Missing HOUSECALL_PRO_API_KEY (or HCP_API_KEY). Add it to .env.local — see .env.example.",
    );
  }

  const baseUrl = (options.baseUrl || process.env.HOUSECALL_PRO_BASE_URL || DEFAULT_BASE).replace(
    /\/+$/,
    "",
  );
  const scheme = (options.authScheme || process.env.HOUSECALL_PRO_AUTH_SCHEME || "token").toLowerCase();
  const companyId = options.companyId || process.env.HOUSECALL_PRO_COMPANY_ID || "";
  const maxRetries = Number(process.env.HOUSECALL_PRO_RATE_LIMIT_MAX_RETRIES || 5);

  function authHeader() {
    if (scheme === "bearer") return `Bearer ${apiKey}`;
    if (scheme === "authorization") return apiKey;
    return `Token ${apiKey}`;
  }

  async function request(method, pathname, { query, body, pathParams } = {}) {
    let resolved = pathname;
    for (const [k, v] of Object.entries(pathParams || {})) {
      resolved = resolved.replaceAll(`{${k}}`, encodeURIComponent(String(v)));
    }
    const url = new URL(`${baseUrl}${resolved.startsWith("/") ? resolved : `/${resolved}`}`);
    for (const [k, v] of Object.entries(query || {})) {
      if (v == null) continue;
      if (Array.isArray(v)) {
        // HCP expects work_status[]=completed (Rails-style), not repeated bare keys.
        const arrayKey = k.endsWith("[]") ? k : `${k}[]`;
        for (const item of v) url.searchParams.append(arrayKey, String(item));
      } else {
        url.searchParams.set(k, String(v));
      }
    }

    let attempt = 0;
    while (true) {
      const headers = {
        Accept: "application/json",
        Authorization: authHeader(),
      };
      if (companyId) headers["X-Company-Id"] = companyId;
      if (body !== undefined) headers["Content-Type"] = "application/json";

      const res = await fetch(url, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });

      const contentType = res.headers.get("content-type") || "";
      const payload = contentType.includes("application/json")
        ? await res.json().catch(() => null)
        : await res.text();

      if (res.status === 429 && attempt < maxRetries) {
        const reset = res.headers.get("RateLimit-Reset");
        const waitMs = reset
          ? Math.max(1000, Number(reset) * 1000 - Date.now())
          : Math.min(1000 * 2 ** attempt, 32000);
        attempt += 1;
        await sleep(waitMs);
        continue;
      }

      if (!res.ok) {
        throw new HcpApiError(
          `HCP ${method} ${resolved} failed: ${res.status} ${res.statusText}`,
          res.status,
          payload,
        );
      }
      return payload;
    }
  }

  return {
    get: (pathname, opts) => request("GET", pathname, opts),
    listJobs: (query = {}) => request("GET", "/jobs", { query }),
    getJob: (jobId) => request("GET", "/jobs/{jobId}", { pathParams: { jobId } }),
    listJobLineItems: (jobId) =>
      request("GET", "/jobs/{jobId}/line_items", { pathParams: { jobId } }),
    listPricebookServices: (query = {}) =>
      request("GET", "/pricebook/services", { query }).catch(() =>
        request("GET", "/api/pricebook/services", { query }).catch(() =>
          request("GET", "/v1/pricebook/services", { query }),
        ),
      ),
  };
}

/** Convert HCP money fields (often cents) to dollars. */
export function toDollars(amount) {
  if (amount == null || amount === "") return null;
  const n = Number(amount);
  if (!Number.isFinite(n)) return null;
  // Typical window tickets are <$5k. Values like 29000 are cents.
  if (Number.isInteger(n) && Math.abs(n) >= 1000) return Math.round((n / 100) * 100) / 100;
  return Math.round(n * 100) / 100;
}

export function formatCustomerName(customer) {
  if (!customer) return "";
  const parts = [customer.first_name, customer.last_name].filter(Boolean);
  if (parts.length) return parts.join(" ");
  return customer.company || customer.display_name || "";
}

export function formatServiceAddress(address) {
  if (!address) return { street: "", city: "", zip: "", state: "" };
  const street = [address.street, address.street_line_2].filter(Boolean).join(" ").trim();
  return {
    street,
    city: address.city || "",
    zip: address.zip || "",
    state: address.state || "",
  };
}

export function jobCompletedAt(job) {
  return (
    job?.work_timestamps?.completed_at ||
    job?.completed_at ||
    job?.work_timestamps?.finished_at ||
    ""
  );
}

export function jobPaidAmount(job) {
  const total = toDollars(job?.total_amount);
  if (total == null) return null;
  const outstanding = toDollars(job?.outstanding_balance) ?? 0;
  const paid = Math.round((total - outstanding) * 100) / 100;
  // Prefer paid when job is complete; fall back to total.
  if (paid > 0) return paid;
  return total;
}

export function jobDescriptionWithTags(job, lineItemNames = []) {
  const parts = [];
  if (job?.description) parts.push(String(job.description).trim());
  if (lineItemNames.length) {
    parts.push(`Line items: ${lineItemNames.join("; ")}`);
  }
  const tags = Array.isArray(job?.tags) ? job.tags.filter(Boolean) : [];
  if (tags.length) parts.push(`Job tags: ${tags.join(", ")}`);
  if (job?.job_type || job?.job_type_name) {
    parts.push(`Job type: ${job.job_type_name || job.job_type}`);
  }
  return parts.join("\n");
}

/**
 * Paginate GET /jobs. work_status can be string or array.
 */
export async function fetchAllJobs(client, { query = {}, maxPages = 500, onPage } = {}) {
  const jobs = [];
  let page = Number(query.page || 1);
  const pageSize = Number(query.page_size || 100);

  while (page <= maxPages) {
    const payload = await client.listJobs({ ...query, page, page_size: pageSize });
    const batch = payload?.jobs || payload?.data || (Array.isArray(payload) ? payload : []);
    if (!batch.length) break;
    jobs.push(...batch);
    if (onPage) onPage(page, batch.length, jobs.length);
    const totalPages = payload?.total_pages ?? payload?.page_count;
    if (totalPages != null && page >= Number(totalPages)) break;
    if (batch.length < pageSize) break;
    page += 1;
  }
  return jobs;
}

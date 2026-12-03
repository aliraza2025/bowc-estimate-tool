/**
 * Parse price-impacting signals from HCP job descriptions / API job objects.
 * Column B ("Job description") is the primary source.
 */

const WINDOW_TITLE =
  /window\s*clean|outside\s+only|inside\s+only|inside\s+and\s+out|interior\s*(?:and|&)\s*exterior|exterior\s+only|select\s+windows?/i;

const ADDON_TITLE =
  /solar|gutter|screen\s*repair|skylight|pressure\s*wash|power\s*wash|bird\s*barrier|windbreak|mirror|track|slider|hard\s*water|paint\s*scrap|light\s*fixture|travel\s*charge|deck|patio|cobweb/i;

const INCLUDED_TITLE = /included\s+in\s+window/i;

export function hoursBand(hours) {
  if (hours == null || !Number.isFinite(hours)) return null;
  if (hours < 1) return "<1";
  if (hours < 2) return "1-2";
  if (hours < 3) return "2-3";
  if (hours < 4) return "3-4";
  if (hours < 6) return "4-6";
  if (hours < 8) return "6-8";
  return "8+";
}

export function parseDurationFromText(text) {
  const desc = String(text ?? "");
  const m = desc.match(/Duration:\s*([\d.]+)\s*Hrs?/i);
  if (!m) return null;
  const hours = parseFloat(m[1]);
  if (!Number.isFinite(hours) || hours < 0.25 || hours > 16) return null;
  return hours;
}

/** "Job Techs: Danny B, Lunden W. - $425.00" → 2 */
export function parseTechCountFromText(text) {
  const desc = String(text ?? "");
  const m = desc.match(/Job Techs?:\s*([^\n]+)/i);
  if (!m) return null;
  const namesPart = m[1].split(/\s-\s*\$/)[0] || m[1];
  const names = namesPart
    .split(/,|&|\band\b/i)
    .map((s) => s.replace(/\s-\s*\$.*$/, "").trim())
    .filter((s) => s.length > 1 && !/^\$/.test(s) && !/duration/i.test(s));
  if (!names.length) return null;
  return Math.min(8, names.length);
}

/** Sum tech headcount across all Job Techs lines (multi-block jobs). */
export function parseTotalTechCountFromText(text) {
  const desc = String(text ?? "");
  const re = /Job Techs?:\s*([^\n]+)/gi;
  let total = 0;
  let matched = 0;
  let m;
  while ((m = re.exec(desc)) !== null) {
    const namesPart = m[1].split(/\s-\s*\$/)[0] || m[1];
    const names = namesPart
      .split(/,|&|\band\b/i)
      .map((s) => s.replace(/\s-\s*\$.*$/, "").trim())
      .filter((s) => s.length > 1 && !/^\$/.test(s));
    if (names.length) {
      total += names.length;
      matched += 1;
    }
  }
  if (!matched) return null;
  return Math.min(12, total);
}

export function parseMultiStructure(text) {
  const t = String(text ?? "").toLowerCase();
  return /guest\s*house|casita|cabana|adu\b|accessory|pool\s*house|windbreak|studio\b|cottage|garage\s*apartment/.test(
    t,
  );
}

export function parseSelectOrPartial(text) {
  const t = String(text ?? "").toLowerCase();
  return (
    /\bselect\s+windows?\b/.test(t) ||
    /\bpartial\b/.test(t) ||
    /\bselect\s+panes?\b/.test(t) ||
    /\bselect\s+group\b/.test(t) ||
    /outside\s+only\s*-\s*west\s+facing/i.test(t)
  );
}

/**
 * HCP often writes "Outside Only - $15.00" as a *rate*, not the ticket.
 * Treat tiny dash-prices (<$40) as per-pane/rate, not invoice amount.
 */
export function isLikelyPerPaneRate(amount) {
  return amount != null && amount > 0 && amount < 40;
}

export function countPricedLineBlocks(text) {
  const desc = String(text ?? "");
  const blocks = desc.match(/Job Techs?:[^\n]*-\s*\$[\d,]+(?:\.\d{2})?/gi);
  return blocks?.length ?? 0;
}

export function classifyBlockTitle(title) {
  const t = String(title ?? "");
  if (INCLUDED_TITLE.test(t)) return "included";
  if (ADDON_TITLE.test(t) && !WINDOW_TITLE.test(t)) return "addon";
  if (WINDOW_TITLE.test(t)) return "window";
  if (ADDON_TITLE.test(t)) return "addon";
  return "other";
}

/**
 * Parse service blocks from Job description column B.
 *
 *   Window Cleaning Inside and Out
 *   Job Techs: Kevin Cooper - $418.00
 *   Duration: 2.5 Hrs
 *
 *   Window Cleaning Inside and Out - $300.00
 */
export function extractServiceBlocks(text) {
  const desc = String(text ?? "").replace(/\r\n/g, "\n");
  if (!desc.trim()) return [];

  const blocks = [];
  const lines = desc.split("\n").map((l) => l.trim());

  // Pattern A: title line then "Job Techs: … - $X"
  for (let i = 0; i < lines.length; i++) {
    const techMatch = lines[i].match(/^Job Techs?:\s*.*?-\s*\$\s*([\d,]+(?:\.\d{2})?)\s*$/i);
    if (!techMatch) continue;
    const amount = parseFloat(techMatch[1].replace(/,/g, ""));
    if (!Number.isFinite(amount)) continue;

    let title = "";
    for (let j = i - 1; j >= 0; j--) {
      const prev = lines[j];
      if (!prev) continue;
      if (/^Job Techs?:/i.test(prev) || /^Duration:/i.test(prev) || /^Line items:/i.test(prev)) continue;
      title = prev.replace(/\s+\d+(\.\d+)?\s*$/, "").trim();
      break;
    }
    blocks.push({ title, amount, kind: classifyBlockTitle(title) });
  }

  // Pattern B: "Window Cleaning … - $X.XX" when no tech blocks
  if (!blocks.length) {
    const re = /^(.*?)-\s*\$\s*([\d,]+(?:\.\d{2})?)\s*$/gim;
    let m;
    while ((m = re.exec(desc)) !== null) {
      const title = m[1].trim();
      const amount = parseFloat(m[2].replace(/,/g, ""));
      if (!Number.isFinite(amount)) continue;
      if (/^Job Techs?/i.test(title)) continue;
      blocks.push({ title, amount, kind: classifyBlockTitle(title) });
    }
  }

  return blocks;
}

/**
 * Best window-only $ from description:
 * 1) sum of window Job-Tech blocks
 * 2) first-line dash price (if not a per-pane rate)
 */
export function extractWindowAmountFromBlocks(text) {
  const blocks = extractServiceBlocks(text);
  const windowBlocks = blocks.filter((b) => b.kind === "window" && !isLikelyPerPaneRate(b.amount));
  if (windowBlocks.length) {
    const sum = windowBlocks.reduce((s, b) => s + b.amount, 0);
    return {
      windowAmount: Math.round(sum * 100) / 100,
      addonAmount:
        Math.round(blocks.filter((b) => b.kind === "addon").reduce((s, b) => s + b.amount, 0) * 100) /
        100,
      blocks,
      source: "tech_blocks",
    };
  }

  const fl = (String(text).split("\n")[0] || "").trim();
  const dash = fl.match(/-\s*\$\s*([\d,]+(?:\.\d{2})?)\s*$/);
  if (dash) {
    const amount = parseFloat(dash[1].replace(/,/g, ""));
    if (Number.isFinite(amount) && !isLikelyPerPaneRate(amount) && amount >= 50) {
      return {
        windowAmount: amount,
        addonAmount: 0,
        blocks,
        source: "dash_price",
      };
    }
  }

  return { windowAmount: null, addonAmount: null, blocks, source: null };
}

export function durationFromWorkTimestamps(job) {
  const start = job?.work_timestamps?.started_at;
  const end = job?.work_timestamps?.completed_at;
  if (!start || !end) return null;
  const ms = Date.parse(end) - Date.parse(start);
  if (!Number.isFinite(ms) || ms <= 0) return null;
  const hours = ms / 3_600_000;
  if (hours < 0.25 || hours > 16) return null;
  return Math.round(hours * 100) / 100;
}

export function durationFromSchedule(job) {
  const start = job?.schedule?.scheduled_start;
  const end = job?.schedule?.scheduled_end;
  if (!start || !end) return null;
  const ms = Date.parse(end) - Date.parse(start);
  if (!Number.isFinite(ms) || ms <= 0) return null;
  const hours = ms / 3_600_000;
  if (hours < 0.5 || hours > 12) return null;
  return Math.round(hours * 100) / 100;
}

export function techCountFromJob(job) {
  const assigned = job?.assigned_employees;
  if (Array.isArray(assigned) && assigned.length) return Math.min(8, assigned.length);
  return null;
}

export function resolveDurationHours(job, description) {
  return (
    parseDurationFromText(description) ??
    durationFromWorkTimestamps(job) ??
    durationFromSchedule(job) ??
    null
  );
}

export function resolveTechCount(job, description) {
  return (
    techCountFromJob(job) ??
    parseTotalTechCountFromText(description) ??
    parseTechCountFromText(description) ??
    null
  );
}

export function parseDescriptionSignals(description, job = null) {
  const text = String(description ?? "");
  const durationHours = resolveDurationHours(job, text);
  const techCount = resolveTechCount(job, text);
  const multiStructure = parseMultiStructure(text);
  const selectOrPartial = parseSelectOrPartial(text);
  const extracted = extractWindowAmountFromBlocks(text);
  const lineBlocks = countPricedLineBlocks(text);
  return {
    durationHours,
    techCount,
    multiStructure: multiStructure || lineBlocks >= 2,
    selectOrPartial,
    lineBlocks,
    hoursBand: hoursBand(durationHours),
    windowAmount: extracted.windowAmount,
    addonAmount: extracted.addonAmount,
    amountSource: extracted.source,
    serviceBlocks: extracted.blocks,
  };
}

export function median(arr) {
  if (!arr?.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round(((s[m - 1] + s[m]) / 2) * 100) / 100;
}

export function avg(arr) {
  if (!arr?.length) return null;
  return Math.round((arr.reduce((a, b) => a + b, 0) / arr.length) * 100) / 100;
}

/**
 * Classify HCP job descriptions for window-cleaning pricing calibration.
 * Keeps: inside only, outside only, inside and out.
 * Drops: solar, gutter, skylight, screen repair, lighting, track, slider, etc.
 */

import {
  extractWindowAmountFromBlocks,
  isLikelyPerPaneRate,
  parseSelectOrPartial,
} from "./description-signals.mjs";

export const NON_WINDOW_KEYWORDS = [
  { key: "solar_panel", patterns: [/solar\s*panel/i, /\bsolar\b/i] },
  { key: "gutter", patterns: [/gutter/i, /ledges?\s+cleaned/i] },
  { key: "screen_repair", patterns: [/screen\s*repair/i] },
  { key: "screen_cleaning", patterns: [/screen\s*clean/i] },
  { key: "skylight", patterns: [/skylight/i] },
  { key: "pressure_wash", patterns: [/pressure\s*wash/i, /power\s*wash/i, /soft\s*wash/i] },
  { key: "bird_barrier", patterns: [/bird\s*barrier/i] },
  { key: "lighting", patterns: [/lighting/i, /christmas\s*light/i, /holiday\s*light/i] },
  { key: "slider", patterns: [/slider/i] },
  { key: "track", patterns: [/\btrack\b/i, /track\s*clean/i] },
  { key: "paint_scraping", patterns: [/paint\s*scrap/i, /scraping/i] },
  { key: "awning", patterns: [/awning/i] },
  { key: "mirror", patterns: [/mirror/i] },
  { key: "chandelier", patterns: [/chandelier/i] },
  { key: "roof", patterns: [/\broof\b/i] },
  { key: "concrete", patterns: [/concrete/i] },
  { key: "deck", patterns: [/\bdeck\b/i] },
  { key: "patio", patterns: [/patio/i] },
  { key: "driveway", patterns: [/driveway/i] },
  { key: "siding", patterns: [/siding/i] },
  { key: "fan", patterns: [/fan\s*clean/i, /ceiling\s*fan/i] },
  { key: "blind", patterns: [/\bblinds?\b/i] },
  { key: "shutter", patterns: [/shutter/i] },
  { key: "caulking", patterns: [/caulk/i] },
  { key: "hard_water", patterns: [/hard\s*water/i] },
  { key: "construction_clean", patterns: [/construction\s*clean/i, /post\s*construction/i] },
  { key: "cobweb", patterns: [/cobweb/i, /web\s*removal/i] },
  { key: "garage", patterns: [/garage\s*door/i] },
  { key: "windbreak", patterns: [/windbreak/i] },
  { key: "travel_charge", patterns: [/travel\s*charge/i] },
];

export const PURE_WINDOW_CATEGORIES = new Set([
  "window_inside_and_out",
  "window_outside_only",
  "window_inside_only",
]);

export function firstLine(text) {
  return (text || "").split(/\n/)[0].trim();
}

export function hasWindowCleaning(text) {
  const t = text.toLowerCase();
  if (/window\s*clean/i.test(t)) return true;
  if (/clean(?:ing)?\s+(?:the\s+)?windows/i.test(t)) return true;
  if (/interior\s+and\s+exterior/i.test(t) && /window/i.test(t)) return true;
  if (/interior\s*&\s*exterior/i.test(t) && /window/i.test(t)) return true;
  if (/(?:inside|outside)\s+only/i.test(t) && /window/i.test(t)) return true;
  if (/window\s+wash/i.test(t)) return true;
  return false;
}

export function isAmbiguous(text) {
  const t = text.toLowerCase();
  const fl = firstLine(text).toLowerCase();
  const ambiguousPatterns = [
    /^select\s+windows?\b/i,
    /\bselect\s+windows?\b/i,
    /\bpartial\b/i,
    /\bsome\s+windows?\b/i,
    /\bfew\s+windows?\b/i,
    /\bonly\s+(?:the\s+)?(?:office|kitchen|bedroom|bathroom|master|front|back|east|west|north|south)/i,
    /\boffice\s+only\b/i,
    /(?:west|east|north|south)\s+facing\s+only/i,
    /\bone\s+side\s+only\b/i,
    /\btbd\b/i,
    /\bas\s+needed\b/i,
    /\bto\s+be\s+determined\b/i,
    /select\s+group/i,
    /select\s+windows?\s+inside/i,
  ];
  if (ambiguousPatterns.some((p) => p.test(t) || p.test(fl))) return true;
  if (/^select\s+windows?/i.test(fl) && !/inside|outside|interior|exterior|in and out/i.test(t)) return true;
  return false;
}

export function windowScope(text) {
  const t = text.toLowerCase();

  const insideAndOut =
    /inside\s+and\s+out/i.test(t) ||
    /in\s+and\s+out/i.test(t) ||
    /interior\s+and\s+exterior/i.test(t) ||
    /interior\s*&\s*exterior/i.test(t) ||
    /inside\s*&\s*outside/i.test(t) ||
    /inside\s+and\s+outside/i.test(t);

  const insideOnly =
    /window[^\n]*\(inside\s+only\)/i.test(text) ||
    /window[^\n]*inside\s+only/i.test(text) ||
    (/interior\s+only/i.test(t) && /window/i.test(t)) ||
    /^inside\s+only\s+window/i.test(firstLine(text).toLowerCase());

  const outsideOnly =
    /window[^\n]*\(outside\s+only\)/i.test(text) ||
    /window[^\n]*outside\s+only/i.test(text) ||
    (/exterior\s+only/i.test(t) && /window/i.test(t));

  if (insideAndOut) return "window_inside_and_out";
  if (insideOnly && outsideOnly) return "window_inside_and_out";
  if (insideOnly) return "window_inside_only";
  if (outsideOnly) return "window_outside_only";

  const fl = firstLine(text);
  if (/^window\s+cleaning\b/i.test(fl) && !/inside|outside|interior|exterior/i.test(fl)) {
    return "window_cleaning_unspecified";
  }
  if (hasWindowCleaning(text)) return "window_cleaning_unspecified";
  return null;
}

export function detectNonWindowKeywords(text) {
  const found = new Set();
  for (const { key, patterns } of NON_WINDOW_KEYWORDS) {
    if (patterns.some((p) => p.test(text))) found.add(key);
  }
  return [...found];
}

export function hasOtherServices(text, windowPresent) {
  const keywords = detectNonWindowKeywords(text);
  if (keywords.length) return true;

  const lines = text
    .split(/\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const serviceLike = lines.filter(
    (l) =>
      !/^job techs:/i.test(l) &&
      !/^duration:/i.test(l) &&
      (/\b\d+(\.\d+)?\s*(hrs?|hours?)\b/i.test(l) ||
        /\$\d/.test(l) ||
        /cleaning|repair|barrier|wash|lighting|gutter|solar|skylight|screen|slider|track|paint/i.test(l)),
  );

  if (windowPresent && serviceLike.length > 1) {
    const nonWindowLines = serviceLike.filter((l) => !/window\s*clean/i.test(l));
    if (nonWindowLines.length > 0) return true;
  }

  const fl = firstLine(text);
  if (windowPresent && !/window\s*clean/i.test(fl) && /cleaning|repair|barrier|wash|gutter|solar|skylight|screen/i.test(fl)) {
    return true;
  }

  return false;
}

export function extractWindowOnlyAmount(text) {
  const fromBlocks = extractWindowAmountFromBlocks(text);
  if (fromBlocks.windowAmount != null && fromBlocks.windowAmount >= 50) {
    return fromBlocks.windowAmount;
  }

  // Legacy fallbacks (ignore per-pane rates like -$15.00)
  const patterns = [
    /window\s*cleaning[^$\n]*-\s*\$\s*([\d,]+(?:\.\d{2})?)/gi,
    /window\s*cleaning[^\n]*\n\s*job\s*techs:[^\n]*-\s*\$\s*([\d,]+(?:\.\d{2})?)/gi,
  ];
  for (const re of patterns) {
    let m;
    while ((m = re.exec(text)) !== null) {
      const n = parseFloat(m[1].replace(/,/g, ""));
      if (!Number.isNaN(n) && !isLikelyPerPaneRate(n) && n >= 50) return n;
    }
  }
  return null;
}

export function classifyJobDescription(desc) {
  const text = desc || "";
  const windowPresent = hasWindowCleaning(text);
  const extracted = extractWindowAmountFromBlocks(text);
  const windowAmount = extracted.windowAmount;
  const selectOrPartial = parseSelectOrPartial(text);

  if (!windowPresent) {
    return {
      category: "non_window_only",
      scope: null,
      windowAmount: null,
      addonAmount: extracted.addonAmount,
      amountSource: extracted.source,
      selectOrPartial,
      keywords: detectNonWindowKeywords(text),
      includeForPricing: false,
    };
  }

  // Select/partial jobs: keep window $ when extractable, but tag separately.
  if (isAmbiguous(text) || selectOrPartial) {
    const recoverable = windowAmount != null && windowAmount >= 50;
    const category = windowScope(text) || "window_cleaning_unspecified";
    return {
      category: "ambiguous",
      scope: categoryToEstimateScope(category),
      windowAmount,
      addonAmount: extracted.addonAmount,
      amountSource: extracted.source,
      selectOrPartial: true,
      keywords: detectNonWindowKeywords(text),
      includeForPricing: false,
      includeIfSelectOptIn: recoverable,
    };
  }

  if (hasOtherServices(text, true)) {
    const category = windowScope(text) || "window_cleaning_unspecified";
    return {
      category: "mixed_window_plus_other",
      scope: categoryToEstimateScope(category),
      windowAmount,
      addonAmount: extracted.addonAmount,
      amountSource: extracted.source,
      selectOrPartial,
      keywords: detectNonWindowKeywords(text),
      includeForPricing: windowAmount != null && windowAmount >= 50,
    };
  }

  const category = windowScope(text) || "window_cleaning_unspecified";
  return {
    category,
    scope: categoryToEstimateScope(category),
    windowAmount,
    addonAmount: extracted.addonAmount,
    amountSource: extracted.source,
    selectOrPartial,
    keywords: detectNonWindowKeywords(text),
    includeForPricing: PURE_WINDOW_CATEGORIES.has(category),
  };
}

export function categoryToEstimateScope(category) {
  if (category === "window_outside_only") return "exterior";
  if (category === "window_inside_only") return "interior";
  if (category === "window_inside_and_out") return "interior_exterior";
  if (category === "window_cleaning_unspecified") return "interior_exterior";
  return null;
}

export function isWindowJobDescription(desc) {
  const { includeForPricing, category } = classifyJobDescription(desc);
  return includeForPricing || PURE_WINDOW_CATEGORIES.has(category);
}

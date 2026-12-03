import fs from "node:fs/promises";
import path from "node:path";
import { dataFile } from "./data-dir";
import type { PropertyLookupResult } from "./types";

function cacheFile(): string {
  return dataFile("property-cache.json");
}

type CacheMap = Record<string, PropertyLookupResult>;

async function readCache(): Promise<CacheMap> {
  try {
    const raw = await fs.readFile(cacheFile(), "utf8");
    return JSON.parse(raw) as CacheMap;
  } catch {
    return {};
  }
}

function cacheKey(formatted: string): string {
  return formatted.trim().toLowerCase();
}

export async function getCachedProperty(formatted: string): Promise<PropertyLookupResult | null> {
  const cache = await readCache();
  return cache[cacheKey(formatted)] ?? null;
}

export async function setCachedProperty(
  formatted: string,
  result: PropertyLookupResult,
): Promise<void> {
  const cache = await readCache();
  cache[cacheKey(formatted)] = result;
  const file = cacheFile();
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify(cache, null, 2));
}

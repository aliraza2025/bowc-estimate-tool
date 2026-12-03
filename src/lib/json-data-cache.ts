import fs from "node:fs";
import path from "node:path";

type CacheEntry<T> = { data: T; mtime: number };

const caches = new Map<string, CacheEntry<unknown>>();

export function readJsonData<T>(relativePath: string): T {
  const file = path.join(process.cwd(), relativePath);
  const mtime = fs.statSync(file).mtimeMs;
  const hit = caches.get(relativePath) as CacheEntry<T> | undefined;
  if (hit && hit.mtime === mtime) return hit.data;
  const data = JSON.parse(fs.readFileSync(file, "utf8")) as T;
  caches.set(relativePath, { data, mtime });
  return data;
}

export function invalidateJsonCache(relativePath?: string): void {
  if (relativePath) caches.delete(relativePath);
  else caches.clear();
}

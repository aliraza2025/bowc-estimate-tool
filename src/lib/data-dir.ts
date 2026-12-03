import path from "node:path";

/**
 * Writable data directory.
 * Locally defaults to `./data`. On Fly, set DATA_DIR=/data (volume mount).
 */
export function dataDir(): string {
  const configured = process.env.DATA_DIR?.trim();
  if (configured) {
    return path.isAbsolute(configured)
      ? configured
      : path.join(process.cwd(), configured);
  }
  return path.join(process.cwd(), "data");
}

export function dataFile(...parts: string[]): string {
  return path.join(dataDir(), ...parts);
}

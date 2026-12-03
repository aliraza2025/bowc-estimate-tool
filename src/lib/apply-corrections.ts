import path from "node:path";
import { invalidateJsonCache } from "./json-data-cache";

/**
 * Runs the local ML apply-corrections script. Kept opaque to the bundler
 * so Turbopack/Webpack do not try to resolve the .mjs path as a module.
 */
export async function applyCorrectionsToModel(): Promise<{ ok: boolean; error?: string }> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { spawn } = require("node:child_process") as typeof import("node:child_process");
  const scriptRel = ["ml", "apply-corrections.mjs"].join(path.sep);
  const script = path.join(process.cwd(), scriptRel);

  return new Promise((resolve) => {
    const child = spawn(process.execPath, [script, "--skip-sync"], {
      cwd: process.cwd(),
      stdio: ["ignore", "pipe", "pipe"],
      env: process.env,
    });

    let stderr = "";
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });

    child.on("close", (code) => {
      if (code === 0) {
        invalidateJsonCache();
        resolve({ ok: true });
      } else {
        resolve({ ok: false, error: stderr.trim() || `apply-corrections exited ${code}` });
      }
    });

    child.on("error", (err) => {
      resolve({ ok: false, error: err.message });
    });
  });
}

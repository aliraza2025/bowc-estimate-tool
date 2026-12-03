/**
 * Apply logged price corrections to live lookup tables.
 *
 * Usage: npm run apply:corrections
 */
import { spawn } from "node:child_process";
import path from "node:path";

const root = process.cwd();

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd: root, stdio: "inherit", shell: false });
    child.on("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${cmd} ${args.join(" ")} exited ${code}`));
    });
  });
}

const skipSync = process.argv.includes("--skip-sync");

async function main() {
  console.log("Applying price corrections to lookup tables…\n");
  if (!skipSync) await run("node", ["ml/sync-correction-log.mjs"]);
  await run("node", ["ml/build-price-lookup.mjs"]);
  await run("node", ["ml/build-address-lookup.mjs"]);
  await run("node", ["ml/promote-customer-data.mjs"]);
  console.log("\nDone — restart dev server if running to pick up data/price-lookup.json changes.");
}

main().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});

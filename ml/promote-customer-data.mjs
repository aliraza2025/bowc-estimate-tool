/**
 * Promote customer calibration + model artifacts to live app data files.
 */
import fs from "node:fs/promises";
import path from "node:path";

const root = process.cwd();
const pairs = [
  ["data/customer-calibration.json", "data/calibration.json"],
  ["data/customer-model-artifacts.json", "data/model-artifacts.json"],
  ["data/price-lookup.json", "data/price-lookup.json"],
];
const rulesFile = path.join(root, "data", "rules.json");

async function main() {
  for (const [src, dest] of pairs) {
    const raw = await fs.readFile(path.join(root, src), "utf8");
    await fs.writeFile(path.join(root, dest), raw);
    console.log(`Promoted ${src} → ${dest}`);
  }

  const cal = JSON.parse(await fs.readFile(path.join(root, "data/calibration.json"), "utf8"));
  const rules = JSON.parse(await fs.readFile(rulesFile, "utf8"));
  rules.benchmarks = {
    ...rules.benchmarks,
    exteriorOnlyAvg: cal.benchmarks.exteriorOnlyAvg,
    interiorExteriorAvg: cal.benchmarks.interiorExteriorAvg,
    interiorOnlyAvg: cal.benchmarks.interiorOnlyAvg ?? Math.round(cal.benchmarks.exteriorOnlyAvg * 0.4),
  };
  await fs.writeFile(rulesFile, `${JSON.stringify(rules, null, 2)}\n`);
  console.log(
    `Updated rules.json benchmarks: ext $${rules.benchmarks.exteriorOnlyAvg}, int $${rules.benchmarks.interiorOnlyAvg}, both $${rules.benchmarks.interiorExteriorAvg}`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});

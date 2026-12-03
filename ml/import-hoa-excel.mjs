import fs from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);
const root = process.cwd();
const hoaFile =
  process.argv[2] || path.join(root, "calibration", "Chula_Vista_HOA_Job_Quote.xlsx");
const perHourFile =
  process.argv[3] || path.join(root, "calibration", "Per Hour Price Historic Data.xlsx");
const outputFile = path.join(root, "data", "hoa-calibration.json");
const rulesFile = path.join(root, "data", "rules.json");

const PY = `
import zipfile, xml.etree.ElementTree as ET, re, json, sys

def col_idx(col):
    n = 0
    for c in col:
        n = n * 26 + (ord(c) - 64)
    return n - 1

def read_sheet(z, sheet):
    shared = []
    if 'xl/sharedStrings.xml' in z.namelist():
        root = ET.fromstring(z.read('xl/sharedStrings.xml'))
        ns = {'m': 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}
        for si in root.findall('m:si', ns):
            shared.append(''.join((t.text or '') for t in si.findall('.//m:t', ns)))
    root = ET.fromstring(z.read(f'xl/worksheets/{sheet}'))
    ns = {'m': 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}
    rows = {}
    for row in root.findall('.//m:sheetData/m:row', ns):
        r_idx = int(row.get('r', 0))
        cells = {}
        for c in row.findall('m:c', ns):
            ref = c.get('r', '')
            m = re.match(r'([A-Z]+)', ref)
            if not m:
                continue
            col = col_idx(m.group(1))
            t = c.get('t')
            v = c.find('m:v', ns)
            if v is None or v.text is None:
                val = ''
            elif t == 's':
                val = shared[int(v.text)]
            else:
                val = v.text
            cells[col] = val
        if cells:
            max_col = max(cells)
            rows[r_idx] = [cells.get(i, '') for i in range(max_col + 1)]
    return [rows[k] for k in sorted(rows.keys())]

path = sys.argv[1]
with zipfile.ZipFile(path) as z:
    sheets = {}
    for name in z.namelist():
        if name.startswith('xl/worksheets/sheet') and name.endswith('.xml'):
            key = name.split('/')[-1]
            sheets[key] = read_sheet(z, key)
    print(json.dumps(sheets))
`;

async function readXlsx(filePath) {
  const { stdout } = await exec("python3", ["-c", PY, filePath], { maxBuffer: 10 * 1024 * 1024 });
  return JSON.parse(stdout);
}

function num(v) {
  const n = Number(String(v).replace(/[$,\s]/g, ""));
  return Number.isFinite(n) ? n : null;
}

function avg(arr) {
  return arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0;
}

function linearPanesPerSqft(units) {
  const xs = units.map((u) => u.sqft);
  const ys = units.map((u) => u.totalPanes);
  const mx = avg(xs);
  const my = avg(ys);
  let nume = 0;
  let deno = 0;
  for (let i = 0; i < xs.length; i += 1) {
    nume += (xs[i] - mx) * (ys[i] - my);
    deno += (xs[i] - mx) ** 2;
  }
  const slope = deno ? nume / deno : 0.029;
  const intercept = my - slope * mx;
  return { slope, intercept };
}

async function main() {
  const hoaSheets = await readXlsx(hoaFile);
  const phSheets = await readXlsx(perHourFile);

  const unitRows = hoaSheets["sheet2.xml"] || [];
  const units = [];
  for (const row of unitRows.slice(1)) {
    if (!row[0] || !String(row[0]).includes(",")) continue;
    const sqft = num(row[1]);
    const small = num(row[4]) ?? 0;
    const med = num(row[5]) ?? 0;
    const large = num(row[6]) ?? 0;
    const price = num(row[12]);
    if (!sqft || !price) continue;
    const totalPanes = small + med + large;
    if (totalPanes <= 0) continue;
    units.push({
      address: row[0],
      sqft,
      bedrooms: num(row[2]),
      bathrooms: num(row[3]),
      panes: { small, medium: med, large, skylight: num(row[7]) ?? 0 },
      totalPanes,
      price,
      propertyType: row[14] || "Townhome",
    });
  }

  const { slope, intercept } = linearPanesPerSqft(units);
  const mix = {
    small: avg(units.map((u) => u.panes.small / u.totalPanes)),
    medium: avg(units.map((u) => u.panes.medium / u.totalPanes)),
    large: avg(units.map((u) => u.panes.large / u.totalPanes)),
  };

  const townhomeSummary = (hoaSheets["sheet4.xml"] || []).find((r) => r[0] === "Avg price");
  const sfhRows = hoaSheets["sheet5.xml"] || [];
  const sfhTotal = sfhRows.find((r) => String(r[0]).trim() === "Total ");
  const sfhAvg = sfhTotal && num(sfhTotal[1]) ? num(sfhTotal[2]) / num(sfhTotal[1]) : 395;

  const laborTiers = (phSheets["sheet2.xml"] || [])
    .map((r) => ({ jobPrice: num(r[5]), laborBase: num(r[6]) }))
    .filter((t) => t.jobPrice && t.laborBase);

  const billRate = laborTiers.length ? laborTiers[0].laborBase : 120;
  const markup = laborTiers.length ? avg(laborTiers.map((t) => t.jobPrice / t.laborBase)) : 1.5;

  const out = {
    generatedAt: new Date().toISOString(),
    sourceFiles: [path.basename(hoaFile), path.basename(perHourFile)],
    townhomeUnits: units,
    townhomePaneModel: {
      sqftSlope: Math.round(slope * 10000) / 10000,
      sqftIntercept: Math.round(intercept * 100) / 100,
      paneMix: {
        small: Math.round(mix.small * 1000) / 1000,
        medium: Math.round(mix.medium * 1000) / 1000,
        large: Math.round(mix.large * 1000) / 1000,
      },
      minPanes: Math.min(...units.map((u) => u.totalPanes)),
      maxPanes: Math.max(...units.map((u) => u.totalPanes)),
    },
    benchmarks: {
      townhomeInteriorExterior: num(townhomeSummary?.[2]) ?? Math.round(avg(units.map((u) => u.price))),
      singleFamilyInteriorExterior: Math.round(sfhAvg * 100) / 100,
    },
    labor: {
      billRatePerHour: Math.round(billRate * 100) / 100,
      customerMarkup: Math.round(markup * 1000) / 1000,
      setupHours: 0.5,
      priceTiers: laborTiers,
    },
  };

  await fs.writeFile(outputFile, `${JSON.stringify(out, null, 2)}\n`);

  const rules = JSON.parse(await fs.readFile(rulesFile, "utf8"));
  const updated = {
    ...rules,
    propertyKinds: {
      house: { sqftBands: rules.sqftBands, storyMultipliers: rules.storyMultipliers, paneMix: rules.paneMix },
      townhome: {
        paneModel: out.townhomePaneModel,
        benchmarkInteriorExterior: out.benchmarks.townhomeInteriorExterior,
      },
      apartment: {
        sqftCap: 2800,
        surfaceMultiplier: 0.7,
        benchmarkInteriorExterior: Math.round(out.benchmarks.townhomeInteriorExterior * 0.85),
      },
    },
    labor: out.labor,
    benchmarks: {
      ...rules.benchmarks,
      townhomeInteriorExterior: Math.round(out.benchmarks.townhomeInteriorExterior),
      singleFamilyInteriorExterior: Math.round(out.benchmarks.singleFamilyInteriorExterior),
    },
  };
  await fs.writeFile(rulesFile, `${JSON.stringify(updated, null, 2)}\n`);

  console.log(`Wrote ${outputFile} (${units.length} townhome units)`);
  console.log(
    `Pane model: panes ≈ ${out.townhomePaneModel.sqftIntercept} + ${out.townhomePaneModel.sqftSlope} × sqft`,
  );
  console.log(
    `Benchmarks: townhome $${out.benchmarks.townhomeInteriorExterior}, SFH $${out.benchmarks.singleFamilyInteriorExterior}`,
  );
  console.log(`Labor: $${out.labor.billRatePerHour}/hr billed (${out.labor.customerMarkup}x markup)`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});

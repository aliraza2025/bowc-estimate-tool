/**
 * Smoke-test live /api/estimate/predict with comps + hours×rate paths.
 * Usage: node ml/smoke-test-predict.mjs [baseUrl]
 */
const base = process.argv[2] || "http://localhost:3020";

async function loginCookie() {
  const res = await fetch(`${base}/api/auth`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password: process.env.OFFICE_PASSWORD || "blueocean" }),
  });
  if (!res.ok) throw new Error(`Login failed: ${res.status} ${await res.text()}`);
  const setCookie = res.headers.getSetCookie?.() || [];
  const raw = setCookie.length
    ? setCookie.map((c) => c.split(";")[0]).join("; ")
    : (res.headers.get("set-cookie") || "").split(",").map((c) => c.split(";")[0].trim()).join("; ");
  if (!raw.includes("bow_estimate_session")) {
    // Fallback: set session cookie ourselves if login JSON ok
    const json = await res.clone().json().catch(() => ({}));
    if (json.ok !== false) return "bow_estimate_session=ok";
  }
  return raw || "bow_estimate_session=ok";
}

async function predict(label, body, cookie) {
  const res = await fetch(`${base}/api/estimate/predict`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Cookie: cookie,
    },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text.slice(0, 300) };
  }
  return { label, status: res.status, json };
}

function summarize(r) {
  if (r.status !== 200) {
    console.log(`\n❌ ${r.label} → HTTP ${r.status}`);
    console.log(JSON.stringify(r.json, null, 2).slice(0, 500));
    return;
  }
  const p = r.json.price || {};
  const formula = (r.json.warnings || r.json.cost?.formula || []).slice(0, 8);
  console.log(`\n✅ ${r.label}`);
  console.log(`   Quote: $${p.recommended}  (band $${p.band?.low}–$${p.band?.high})`);
  console.log(`   Confidence: ${r.json.confidenceScore}`);
  for (const line of formula) console.log(`   · ${line}`);
}

async function main() {
  console.log(`Testing ${base}/api/estimate/predict\n`);
  const cookie = await loginCookie();
  console.log(`Logged in (cookie: ${cookie.slice(0, 40)}…)\n`);

  const cases = [
    {
      label: "Returning address comps — 2112 Cecelia (exterior, n=55)",
      body: {
        address: {
          street: "2112 Cecelia Terrace",
          city: "San Diego",
          zip: "92110",
          formatted: "2112 Cecelia Terrace, San Diego, CA 92110",
        },
        leadSource: "inbound",
        scope: "exterior",
        propertyKind: "house",
      },
    },
    {
      label: "Returning address comps — 4521 Newport (I&E)",
      body: {
        address: {
          street: "4521 Newport Avenue",
          city: "San Diego",
          zip: "92107",
          formatted: "4521 Newport Avenue, San Diego, CA 92107",
        },
        leadSource: "inbound",
        scope: "interior_exterior",
        propertyKind: "house",
      },
    },
    {
      label: "Returning — 7930 San Carlos (I&E, n=1)",
      body: {
        address: {
          street: "7930 San Carlos Drive",
          city: "San Diego",
          zip: "92119",
          formatted: "7930 San Carlos Drive, San Diego, CA 92119",
        },
        leadSource: "inbound",
        scope: "interior_exterior",
        propertyKind: "house",
      },
    },
    {
      label: "New address path (manual property, no comps) — hours×rate blend",
      body: {
        property: {
          sqft: 2100,
          bedrooms: 3,
          bathrooms: 2,
          stories: 2,
          propertyType: "Single Family",
          address: {
            street: "1234 Fake Test Street",
            city: "San Diego",
            zip: "92107",
            formatted: "1234 Fake Test Street, San Diego, CA 92107",
          },
        },
        leadSource: "inbound",
        scope: "exterior",
        propertyKind: "house",
        parcelFound: true,
        userProvidedSqft: true,
      },
    },
    {
      label: "Interior only — new address",
      body: {
        property: {
          sqft: 1800,
          bedrooms: 3,
          bathrooms: 2,
          stories: 1,
          propertyType: "Single Family",
          address: {
            street: "999 Smoke Test Ave",
            city: "San Diego",
            zip: "92109",
            formatted: "999 Smoke Test Ave, San Diego, CA 92109",
          },
        },
        leadSource: "inbound",
        scope: "interior",
        propertyKind: "house",
        userProvidedSqft: true,
      },
    },
    {
      label: "Angi lead — exterior bundle path",
      body: {
        property: {
          sqft: 1600,
          bedrooms: 3,
          bathrooms: 2,
          stories: 2,
          propertyType: "Single Family",
          address: {
            street: "500 Angi Test Rd",
            city: "San Diego",
            zip: "92104",
            formatted: "500 Angi Test Rd, San Diego, CA 92104",
          },
        },
        leadSource: "angi",
        scope: "exterior",
        propertyKind: "house",
        userProvidedSqft: true,
      },
    },
  ];

  for (const c of cases) {
    summarize(await predict(c.label, c.body, cookie));
  }
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});

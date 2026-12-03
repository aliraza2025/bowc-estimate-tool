# Blue Ocean Estimate Tool

Internal web app for **new customer** address-only phone/Angi quotes — **San Diego County only**.

## Run locally

```bash
cd outputs/estimate-tool
npm install
npm run dev
```

Open http://localhost:3000 — password default: `blueocean` (set `OFFICE_PASSWORD` in `.env.local`).

## Free data stack (no Google / RentCast)

| Piece | Source | Cost |
|-------|--------|------|
| Address autocomplete | [Photon](https://photon.komoot.io/) (OpenStreetMap) | Free |
| Sq ft / beds / baths | [SanGIS parcel layer](https://webmaps.sandiego.gov/) | Free |
| Map preview | OpenStreetMap tiles | Free |

No API keys required for property lookup.

### How it works

1. Employee enters **street**, **city**, **zip** (Photon suggests addresses in SD County)
2. **`POST /api/property`** queries SanGIS `PARCELS_ALL` for assessor sqft, beds, baths
3. **`POST /api/estimate/predict`** runs price + labor-hours regression with guardrails
4. Missing assessor fields use fallback defaults + confidence warning

## Try it

1. Sign in at `/login`
2. Enter lead source + scope + property type (house / apartment)
3. Pick a San Diego County address
4. Click **Predict quote + labor hours**
5. Review quote, labor window, map preview
6. **Copy quote** or **Save quote**

## Training + calibration

### Preferred: sync from Housecall Pro API

1. Put your API key in `.env.local`:

```bash
HOUSECALL_PRO_API_KEY=your_key_here
HOUSECALL_PRO_AUTH_SCHEME=token
```

2. Pull completed jobs and rebuild models/lookups:

```bash
npm run pipeline:hcp-api
```

Or sync only (updates export + live address comps used by quotes):

```bash
npm run sync:hcp
# optional: npm run sync:hcp -- --days=90 --with-line-items
```

### Manual CSV fallback

```bash
npm run train:models -- calibration/hcp-completed-jobs.csv
npm run report:weekly
```

## Refresh pricebook

Update `data/new-customer-pricebook.json` from HCP CSV export when prices change.

# HCP Training Data Contract

## Preferred: Housecall Pro API sync

With `HOUSECALL_PRO_API_KEY` in `.env.local`:

```bash
npm run pipeline:hcp-api
```

This will:

1. Pull completed jobs from the [HCP Public API](https://docs.housecallpro.com/)
2. Merge into `calibration/customer-jobs-export.csv`
3. Build live comps → `data/hcp-job-comps.json` (used on every quote)
4. Clean / enrich / recalibrate / retrain / promote models + lookups

Incremental sync only:

```bash
npm run sync:hcp -- --days=120
```

---

## Quick start (services summary CSV)

If you only have the HCP **Services on Jobs** summary export (like `services_on_jobs_report.csv`):

```bash
npm run calibrate:all
```

This will:

1. Parse service totals → `data/calibration.json` (avg tickets, $/surface, bundle prices)
2. Update `data/rules.json` benchmarks from your real job averages
3. Generate `calibration/hcp-synthetic-training.csv` (sqft-band rows anchored to HCP rates)
4. Train regression coefficients → `data/model-artifacts.json`

Re-run whenever you export a fresh services report from HCP.

---

## Job-level CSV (best accuracy)

For per-job ML (sqft → actual invoice), export **Service line items on jobs** with one row per completed job and columns:

- price target: `invoiceAmount`, `amount`, `jobTotal`, or `total`
- duration target: `durationHours`, `hours`, `clockedHours`, or `actualHours`
- features: `sqft`, `bedrooms`, `bathrooms`, `stories`, `leadSource`, `scope`

Example:

```csv
address,sqft,bedrooms,bathrooms,stories,leadSource,scope,invoiceAmount,durationHours
123 Main St,2100,3,2,2,angi,exterior,325,3.5
```

Save as `calibration/hcp-completed-jobs.csv`, then:

```bash
npm run calibrate:services
npm run train:models -- calibration/hcp-completed-jobs.csv
```

Job-level data overrides synthetic training when 8+ rows are present.

---

## Prediction stack

| Layer | Source |
|-------|--------|
| Surface count | sqft bands + stories (`rules.json`) |
| $/surface | HCP avg tickets (`calibration.json`) |
| Bundle prices | Observed HCP bundle revenue |
| Address / API comps | `address-lookup.json` + `hcp-job-comps.json` |
| ML blend | 20% weight at 8+ rows, 35% at 25+ rows |

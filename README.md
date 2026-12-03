# Blue Ocean Estimate Tool

Internal Next.js quoting app for Blue Ocean Window Cleaning, built to produce consistent San Diego County new-customer phone and Angi quotes from address and property signals, Housecall Pro job history, and exterior-first regression pricing.

**Boss / IT handoff:** see **[INTERNAL_SERVER.md](./INTERNAL_SERVER.md)** — clone, restore data, run on an internal server with **no passwords** (`AUTH_DISABLED=true`).

Live cloud app (optional): https://bowc-estimate-tool.fly.dev

## Public release note

Customer names, street-level address comps, and Housecall Pro job-tracking exports were removed before this repository was made public. Aggregate model metrics and pricing artifacts remain. Restore private data locally for office use; see `INTERNAL_SERVER.md`.

## Business

Blue Ocean Window Cleaning is a San Diego–based residential and commercial cleaning company (founded ~2010) offering window cleaning, solar panel cleaning, pressure washing, gutter cleaning, roof cleaning, screen cleaning/repairs, and related glass services across San Diego and Los Angeles.

| | |
|---|---|
| **Website** | [blueoceanwindowcleaning.com](https://blueoceanwindowcleaning.com/) |
| **Phone** | [(619) 450-6553](tel:6194506553) |
| **Email** | [info@blueoceanwindowcleaning.com](mailto:info@blueoceanwindowcleaning.com) |
| **San Diego HQ** | 11440 W Bernardo Ct Suite 300 PMB3010, San Diego, CA 92127 |
| **Los Angeles** | 355 S Grand Avenue, Suite 2450, Los Angeles, CA 90071 |

### Links

- Website: https://blueoceanwindowcleaning.com/
- Residential window cleaning: https://blueoceanwindowcleaning.com/san-diego-residential-window-cleaning/
- Commercial window cleaning: https://blueoceanwindowcleaning.com/san-diego-commercial-window-cleaning/
- Solar panel cleaning: https://blueoceanwindowcleaning.com/san-diego-solar-panel-cleaning/
- Pressure washing: https://blueoceanwindowcleaning.com/san-diego-pressure-washing/
- Rain gutter cleaning: https://blueoceanwindowcleaning.com/san-diego-rain-gutter-cleaning/
- LinkedIn: https://www.linkedin.com/company/blue-ocean-window-cleaning
- Facebook: https://www.facebook.com/blueoceanwindowcleaningusa/
- Instagram: https://www.instagram.com/blueoceanwindowcleaningusa/
- BBB profile: https://www.bbb.org/us/ca/san-diego/profile/window-cleaning/blue-ocean-window-cleaning-1126-1043324

This estimate tool is an **internal** quoting system for new-customer phone and Angi leads in San Diego County. It is not the public marketing site.

## Overview

This repository contains the Blue Ocean Estimate Tool, an always-on internal web app for office staff and front-desk quoting. It replaces ad-hoc spreadsheet judgment with a blended pricing stack: SanGIS parcel living area, HCP comps, price lookups, and an exterior regression model with Both and Interior derived from Exterior (`Both = Exterior ÷ 0.6`, `Interior = Both × 0.4`).

The product has two surfaces:

- **Main office tool** (`/estimate`) for full estimates, corrections, office log review, and history
- **Office desk** (`/desk`) for simplified manual-entry quotes that always log into the shared office log and corrections queue

On a trusted internal server, set `AUTH_DISABLED=true` so staff open the tool with **no login passwords**. For public/cloud hosts, turn auth back on and set `OFFICE_PASSWORD` / `DESK_PASSWORD` in server env only (never commit them).

## Project Highlights

- Built a Next.js app with main-office and desk quoting surfaces
- Added exterior-first regression quoting with Both / Interior derived from Exterior
- Integrated SanGIS parcel lookup using livable area, Photon address search, and OSM map preview
- Blended HCP address comps, lookup tables, hours×rate signals, and guardrails into phone-ready quotes
- Built desk UI that always shows Exterior and Both prices and logs every quote
- Added Corrections with pagination, office-log sync, and should-be pricing workflow
- Packaged compressed data archives + internal-server setup script for IT handoff
- Optional Fly.io cloud deploy with a persistent `/data` volume

## Internal server (for management)

```bash
git clone https://github.com/aliraza2025/bowc-estimate-tool.git
cd bowc-estimate-tool
chmod +x scripts/internal-setup.sh
./scripts/internal-setup.sh
npm start
```

- Main: `http://SERVER:3000/estimate`
- Desk: `http://SERVER:3000/desk`

Or: `docker compose up --build -d`

Full steps: [INTERNAL_SERVER.md](./INTERNAL_SERVER.md)

## Developer Quick Start

Requirements: Node.js 20+, npm

```bash
npm install
cp .env.example .env.local
# keep AUTH_DISABLED=true for local/internal use
npm run dev
```

Open `http://localhost:3000`.

```bash
npm run lint
npm run build
```

## Main Routes

- `/estimate` — full estimate workspace
- `/corrections` — should-be pricing and model feedback
- `/office-log` — desk quote log and usage status
- `/history` — saved estimates
- `/desk` — front-desk quoting UI
- `/office` — desk quote workspace
- `/login` / `/office/login` — only used when `AUTH_DISABLED=false`

## Project Map

```text
estimate-tool/
├── src/app/                 Next.js routes, auth pages, API handlers
├── src/components/          Estimate, desk, corrections, and shell UI
├── src/lib/                 Pricing, parcels, comps, auth, stores
├── data/                    Model artifacts, lookups, calibration JSON
├── ml/                      Training, HCP sync, validation, diagnostics
├── calibration/             Local training inputs and reports
├── archives/                Compressed data dumps (no secrets)
├── scripts/internal-setup.sh
├── docker-compose.yml       Internal Docker run
├── Dockerfile / fly.toml    Cloud / container build
├── INTERNAL_SERVER.md       Boss / IT handoff
├── .env.example             Env template (no secrets)
└── README.md                Setup overview
```

## Data Archives

Large calibration exports and local runtime snapshots are stored compressed under `archives/` (no `.env` / API keys):

- `archives/bowc-local-data.tar.gz` — full `calibration/` + office-log / usage / estimates / property-cache
- `archives/bowc-model-data.tar.gz` — model + lookup JSON snapshot

```bash
tar -xzf archives/bowc-local-data.tar.gz
```

See `archives/README.md` for details.

## Pricing Stack

1. Resolve address / property features (manual desk entry or Photon + SanGIS)
2. Run exterior OLS as the primary regression quote
3. Derive Both and Interior from Exterior using the 0.6 / 0.4 rule
4. Blend HCP comps, lookup cells, and hours×rate when available
5. Apply guardrails and phone ladder snapping
6. Log desk quotes into office log + corrections

## Environment

Copy `.env.example` to `.env.local` (never commit `.env.local`):

```bash
AUTH_DISABLED=true
NEXT_PUBLIC_APP_URL=http://localhost:3000
DATA_DIR=data
# OFFICE_PASSWORD=   # only if AUTH_DISABLED=false
# DESK_PASSWORD=
# HOUSECALL_PRO_API_KEY=
```

Optional HCP sync:

```bash
npm run sync:hcp
npm run pipeline:hcp-api
npm run apply:job-tracking
```

## Cloud deploy (optional)

Production on Fly.io (`bowc-estimate-tool`) uses a persistent volume and **Fly secrets** for passwords (not git).

```bash
flyctl deploy
```

## Notes

- No passwords or API keys are stored in this repository
- Model JSON under `data/` is committed so quoting works after clone without HCP
- Use `AUTH_DISABLED=true` only on trusted internal networks

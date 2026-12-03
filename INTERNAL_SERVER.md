# Internal server handoff (for management / IT)

This repo is set up so you can clone it onto an office/internal server, restore data, and run without committing or sharing passwords.

## What is included

- Application source (Next.js)
- Trained pricing models and lookups under `data/`
- Compressed calibration + sample runtime data under `archives/` (no `.env`, no API keys)
- Business links and contact info in `README.md`

## What is not included (on purpose)

- `.env.local` / production passwords
- Housecall Pro API keys
- Fly.io secrets

## 1) Access the private GitHub repo

Ask a repo admin to add your GitHub user as a collaborator on:

https://github.com/aliraza2025/bowc-estimate-tool

Then:

```bash
git clone https://github.com/aliraza2025/bowc-estimate-tool.git
cd bowc-estimate-tool
```

## 2) One-command setup (recommended)

Requires Node.js 20+ and npm.

```bash
chmod +x scripts/internal-setup.sh
./scripts/internal-setup.sh
npm start
```

Open:

- Main tool: http://SERVER:3000/estimate
- Desk: http://SERVER:3000/desk

`AUTH_DISABLED=true` means **no login password** on a trusted internal network.

## 3) Docker (optional)

```bash
tar -xzf archives/bowc-local-data.tar.gz
mkdir -p data-runtime
docker compose up --build -d
```

Same URLs on port 3000. Runtime writes go to `./data-runtime`.

## 4) Point staff at your LAN URL

Edit `.env.local` (or compose env):

```bash
AUTH_DISABLED=true
NEXT_PUBLIC_APP_URL=http://192.168.x.x:3000
DATA_DIR=data
```

Rebuild after changing `NEXT_PUBLIC_APP_URL`:

```bash
npm run build && npm start
# or
docker compose up --build -d
```

## 5) If you later need passwords

Only for hosts reachable outside the office LAN:

```bash
AUTH_DISABLED=false
OFFICE_PASSWORD=choose-a-strong-password
DESK_PASSWORD=choose-another-strong-password
```

## 6) Optional HCP refresh

Not required to quote. If you have an API key:

```bash
# in .env.local
HOUSECALL_PRO_API_KEY=...
HOUSECALL_PRO_AUTH_SCHEME=token
npm run sync:hcp
```

## Smoke check

1. Open `/estimate` — should load without a password when auth is disabled
2. Enter an address / sqft and generate a quote
3. Open `/desk` — Exterior + Both prices should appear
4. Open `/corrections` — desk quotes should be listed

## Support paths

| Path | Purpose |
|------|---------|
| `/estimate` | Main quoting |
| `/desk` | Front desk quoting |
| `/corrections` | Should-be pricing |
| `/office-log` | Desk activity log |

Business website: https://blueoceanwindowcleaning.com/  
Phone: (619) 450-6553

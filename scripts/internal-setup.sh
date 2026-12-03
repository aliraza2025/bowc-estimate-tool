#!/usr/bin/env bash
# One-shot setup for an internal office server (no secrets in git).
set -euo pipefail
cd "$(dirname "$0")/.."

echo "==> Restoring compressed calibration / runtime data"
if [[ -f archives/bowc-local-data.tar.gz ]]; then
  tar -xzf archives/bowc-local-data.tar.gz
else
  echo "WARNING: archives/bowc-local-data.tar.gz missing — model JSON in data/ may still work"
fi

echo "==> Installing dependencies"
if [[ -f package-lock.json ]]; then
  npm ci
else
  npm install
fi

if [[ ! -f .env.local ]]; then
  echo "==> Creating .env.local for internal server (auth disabled)"
  cat > .env.local <<'EOF'
AUTH_DISABLED=true
NEXT_PUBLIC_APP_URL=http://localhost:3000
DATA_DIR=data
EOF
  echo "Edit .env.local and set NEXT_PUBLIC_APP_URL to this machine's LAN URL if needed."
else
  echo "==> Keeping existing .env.local"
fi

echo "==> Building production app"
npm run build

cat <<'EOF'

Setup complete.

Run (Node):
  npm start
  # open http://localhost:3000/estimate  and  http://localhost:3000/desk

Or Docker:
  docker compose up --build -d
  # open http://localhost:3000/estimate

No passwords are required while AUTH_DISABLED=true (trusted internal network only).
EOF

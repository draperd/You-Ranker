#!/usr/bin/env bash
# Runs at the start of every Fozzie agent attempt on this repository.
# Idempotent: npm ci reinstalls from the lockfiles, and
# scripts/install-e2e-browser.sh skips whatever is already in ~/.cache
# (Playwright's Chromium, and without root its user-local system libraries
# and fonts), so `npm run test:e2e` works straight away (docs/OFFLINE_MODE.md,
# "Running and writing e2e tests").
set -euo pipefail
cd "$(dirname "$0")/.."
npm ci
npm ci --prefix static/main
bash scripts/install-e2e-browser.sh

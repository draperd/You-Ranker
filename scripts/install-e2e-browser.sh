#!/usr/bin/env bash
# Installs the Chromium that the Playwright e2e tests (npm run test:e2e) use.
#
# - Always: `npx playwright install chromium` (into ~/.cache/ms-playwright).
# - As root: `npx playwright install-deps chromium` installs the system libraries.
# - Otherwise, when the headless shell is missing shared libraries (no root, no
#   sudo, e.g. an agent sandbox), downloads the Debian/Ubuntu packages with a
#   user-local apt state and unpacks them into $E2E_ROOT/root, plus a fonts.conf.
#   playwright.config.ts points the browser at them (LD_LIBRARY_PATH,
#   FONTCONFIG_FILE) when that directory exists.
#
# Idempotent: safe to re-run; it skips work that is already done.
set -euo pipefail

cd "$(dirname "$0")/.."

E2E_ROOT="${FORGE_OFFLINE_E2E_DIR:-$HOME/.cache/forge-offline-e2e}"
PW_CACHE="${PLAYWRIGHT_BROWSERS_PATH:-$HOME/.cache/ms-playwright}"

# Shared libraries the headless shell (and its fontconfig) needs, beyond a
# minimal Debian 12 image. Fonts are required: without them the renderer
# crashes ("Target crashed") as soon as the page renders text.
PACKAGES=(
  libasound2 libatk-bridge2.0-0 libatk1.0-0 libatspi2.0-0 libavahi-client3
  libavahi-common3 libbsd0 libcairo2 libcups2 libdatrie1 libdbus-1-3 libdrm2
  libelogind0 libfontconfig1 libfreetype6 libfribidi0 libgbm1 libglib2.0-0
  libgraphite2-3 libharfbuzz0b libnspr4 libnss3 libpango-1.0-0 libpixman-1-0
  libpng16-16 libthai0 libwayland-server0 libx11-6 libxau6 libxcb-render0
  libxcb-shm0 libxcb1 libxcomposite1 libxdamage1 libxext6 libxfixes3 libxi6
  libxkbcommon0 libxrandr2 libxrender1 fontconfig-config fonts-dejavu-core
  libx11-data libxdmcp6 libmd0
)

echo "[e2e-browser] installing Playwright Chromium"
npx --yes playwright install chromium

if [ "$(id -u)" = "0" ]; then
  echo "[e2e-browser] running as root: installing system dependencies"
  npx --yes playwright install-deps chromium
  exit 0
fi

# The binary is chrome-*/headless_shell or (newer builds)
# chrome-headless-shell-<os>/chrome-headless-shell.
shell_bin="$(ls -d "$PW_CACHE"/chromium_headless_shell-*/chrome-*/headless_shell \
  "$PW_CACHE"/chromium_headless_shell-*/chrome-*/chrome-headless-shell 2>/dev/null | sort | tail -n 1 || true)"
if [ -z "$shell_bin" ]; then
  echo "[e2e-browser] could not find the Chromium headless shell under $PW_CACHE" >&2
  exit 1
fi

lib_dirs() {
  local dirs=""
  for d in "$E2E_ROOT"/root/usr/lib/*-linux-gnu "$E2E_ROOT"/root/lib/*-linux-gnu; do
    [ -d "$d" ] && dirs="${dirs:+$dirs:}$d"
  done
  printf '%s' "$dirs"
}

missing_libs() {
  local extra
  extra="$(lib_dirs)"
  LD_LIBRARY_PATH="${extra}${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}" ldd "$shell_bin" | grep "not found" || true
}

write_fonts_conf() {
  mkdir -p "$E2E_ROOT/fc-cache"
  cat >"$E2E_ROOT/fonts.conf" <<EOF
<?xml version="1.0"?>
<!DOCTYPE fontconfig SYSTEM "fonts.dtd">
<fontconfig>
  <dir>$E2E_ROOT/root/usr/share/fonts</dir>
  <cachedir>$E2E_ROOT/fc-cache</cachedir>
  <include ignore_missing="yes">$E2E_ROOT/root/etc/fonts/conf.d</include>
</fontconfig>
EOF
}

if [ -z "$(missing_libs)" ]; then
  if [ -d "$E2E_ROOT/root" ]; then
    write_fonts_conf
    echo "[e2e-browser] Chromium ready (user-local libraries in $E2E_ROOT/root)"
  else
    echo "[e2e-browser] Chromium ready (system libraries)"
  fi
  exit 0
fi

echo "[e2e-browser] Chromium is missing system libraries and this is not root:"
missing_libs
echo "[e2e-browser] fetching them into $E2E_ROOT/root with a user-local apt"

if ! command -v apt-get >/dev/null || ! command -v dpkg >/dev/null; then
  echo "[e2e-browser] apt-get/dpkg not available; install Chromium's dependencies manually" >&2
  exit 1
fi

mkdir -p "$E2E_ROOT/state/lists/partial" "$E2E_ROOT/cache/archives/partial" "$E2E_ROOT/root" "$E2E_ROOT/debs"
APT_OPTS=(
  -o "Dir::State=$E2E_ROOT/state"
  -o "Dir::State::status=/var/lib/dpkg/status"
  -o "Dir::Cache=$E2E_ROOT/cache"
  -o "Debug::NoLocking=1"
)
# apt-get prints a harmless "rm: cannot remove /var/cache/apt/..." without root.
apt-get "${APT_OPTS[@]}" update 2>&1 | grep -v "cannot remove" || true
(cd "$E2E_ROOT/debs" && apt-get "${APT_OPTS[@]}" download "${PACKAGES[@]}")
for deb in "$E2E_ROOT"/debs/*.deb; do
  dpkg -x "$deb" "$E2E_ROOT/root"
done
write_fonts_conf

still_missing="$(missing_libs)"
if [ -n "$still_missing" ]; then
  echo "[e2e-browser] still missing after the user-local install:" >&2
  echo "$still_missing" >&2
  exit 1
fi
echo "[e2e-browser] Chromium ready (user-local libraries in $E2E_ROOT/root)"

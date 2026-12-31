#!/bin/sh
set -e
BAKED=/root/.cloakbrowser
LIVE=/app/data/.cloakbrowser
if find "$LIVE" -maxdepth 1 -name 'chromium-*-pro' 2>/dev/null | grep -q .; then
  exit 0
fi
SRC=$(find "$BAKED" -maxdepth 1 -name 'chromium-*-pro' 2>/dev/null | head -n 1 || true)
if [ -z "$SRC" ]; then
  exit 0
fi
mkdir -p "$LIVE"
cp -a "$SRC" "$LIVE/"
echo "Seeded Cloak Pro binary from image: $(basename "$SRC")"

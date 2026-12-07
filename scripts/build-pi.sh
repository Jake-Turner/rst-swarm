#!/usr/bin/env bash
# Build pi from source at the pinned tag. Model data comes from the published pi-ai
# tarball of the same version, so the build is offline and reproducible.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
source <(grep -E '^(repo|tag)=' "$root/PI_PIN")
[ -d "$root/vendor/pi/.git" ] || git clone --depth 1 --branch "$tag" "$repo" "$root/vendor/pi"
cd "$root/vendor/pi"
git fetch --depth 1 origin tag "$tag" 2>/dev/null || true
git checkout -q "$tag"
npm ci --no-audit --no-fund
tmp="$(mktemp -d)"
(cd "$tmp" && npm pack "@earendil-works/pi-ai@${tag#v}" --ignore-scripts --silent >/dev/null && tar xzf ./*.tgz)
mkdir -p packages/ai/src/providers/data
cp "$tmp"/package/dist/providers/data/*.json "$tmp"/package/dist/providers/data/.manifest.json packages/ai/src/providers/data/
rm -rf "$tmp"
npm run build:offline
node packages/coding-agent/dist/cli.js --version

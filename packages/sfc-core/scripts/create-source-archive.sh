#!/usr/bin/env bash
set -euo pipefail

# Module responsibility: generate the complete Corresponding Source archive for the published WASM.
PACKAGE="$(cd "$(dirname "$0")/.." && pwd)"
COMMIT="$(tr -d '[:space:]' < "$PACKAGE/UPSTREAM_COMMIT.txt")"
SRC="${SNES9X2002_SOURCE_DIR:-${SNES_SOURCE_DIR:-}}"
OUT_DIR="${SOURCE_ARCHIVE_DIR:-$PACKAGE/release}"
VERSION="$(node -e 'process.stdout.write(require(process.argv[1]).version)' "$PACKAGE/package.json")"
ARCHIVE="$OUT_DIR/nostplay-sfc-core-$VERSION-source.tar.gz"

if [[ -z "$SRC" ]]; then
  echo "SNES9X2002_SOURCE_DIR is required." >&2
  exit 2
fi
if ! git -C "$SRC" rev-parse --git-dir >/dev/null 2>&1; then
  echo "SNES9X2002_SOURCE_DIR must be a Git checkout so the exact commit can be archived." >&2
  exit 2
fi
ACTUAL_COMMIT="$(git -C "$SRC" rev-parse HEAD)"
if [[ "$ACTUAL_COMMIT" != "$COMMIT" ]]; then
  echo "snes9x2002 source commit mismatch: expected $COMMIT, got $ACTUAL_COMMIT" >&2
  exit 2
fi
if [[ -n "$(git -C "$SRC" status --porcelain --untracked-files=no)" ]]; then
  echo "snes9x2002 source has tracked local changes; use a clean checkout." >&2
  exit 2
fi

STAGE="$(mktemp -d "${TMPDIR:-/tmp}/nostplay-sfc-core-source.XXXXXX")"
trap 'rm -rf "$STAGE"' EXIT
mkdir -p "$STAGE/upstream" "$STAGE/local" "$OUT_DIR"

git -C "$SRC" archive --format=tar "$COMMIT" | tar -xf - -C "$STAGE/upstream"
cp "$PACKAGE/package.json" "$PACKAGE/README.md" "$PACKAGE/README.zh-CN.md" \
  "$PACKAGE/NOTICE.md" "$PACKAGE/SOURCE.md" "$PACKAGE/THIRD_PARTY_NOTICES.md" \
  "$PACKAGE/LICENSE" "$PACKAGE/UPSTREAM_COMMIT.txt" "$STAGE/local/"
cp -R "$PACKAGE/src" "$PACKAGE/scripts" "$PACKAGE/native" "$PACKAGE/third_party" "$PACKAGE/licenses" "$STAGE/local/"

cat > "$STAGE/SOURCE-MANIFEST.txt" <<MANIFEST
Package: @nostplay/sfc-core
Version: $VERSION
Upstream: https://github.com/libretro/snes9x2002
Commit: $COMMIT
WASM: wasm/snes.wasm
WASM-SHA256: $(awk '{print $1}' "$PACKAGE/wasm/snes.sha256")
Local adapter: local/native/snes_wasm.cpp
Local patch: local/third_party/snes9x2002/pocket-snes-wasm.patch
Build script: local/scripts/build-wasm.sh
Generated: $(date -u +%Y-%m-%dT%H:%M:%SZ)
MANIFEST

tar -czf "$ARCHIVE" -C "$STAGE" .
(
  cd "$OUT_DIR"
  shasum -a 256 "$(basename "$ARCHIVE")" | tee "$(basename "$ARCHIVE").sha256"
)

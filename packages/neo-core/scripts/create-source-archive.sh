#!/usr/bin/env bash
set -euo pipefail

# Module responsibility: generate the complete Corresponding Source archive for the published WASM.
PACKAGE="$(cd "$(dirname "$0")/.." && pwd)"
COMMIT="$(tr -d '[:space:]' < "$PACKAGE/UPSTREAM_COMMIT.txt")"
LITHOGEN_COMMIT="$(tr -d '[:space:]' < "$PACKAGE/third_party/lithogen/UPSTREAM_COMMIT.txt")"
SRC="${GEOLITH_SOURCE_DIR:-}"
LITHOGEN_SRC="${LITHOGEN_SOURCE_DIR:-}"
OUT_DIR="${SOURCE_ARCHIVE_DIR:-$PACKAGE/release}"
VERSION="$(node -e 'process.stdout.write(require(process.argv[1]).version)' "$PACKAGE/package.json")"
ARCHIVE="$OUT_DIR/nostplay-neo-core-$VERSION-source.tar.gz"

if [[ -z "$SRC" ]]; then
  echo "GEOLITH_SOURCE_DIR is required." >&2
  exit 2
fi
if [[ -z "$LITHOGEN_SRC" ]]; then
  echo "LITHOGEN_SOURCE_DIR is required." >&2
  exit 2
fi
if ! git -C "$SRC" rev-parse --git-dir >/dev/null 2>&1; then
  echo "GEOLITH_SOURCE_DIR must be a Git checkout so the exact commit can be archived." >&2
  exit 2
fi
ACTUAL_COMMIT="$(git -C "$SRC" rev-parse HEAD)"
if [[ "$ACTUAL_COMMIT" != "$COMMIT" ]]; then
  echo "Geolith source commit mismatch: expected $COMMIT, got $ACTUAL_COMMIT" >&2
  exit 2
fi
if [[ -n "$(git -C "$SRC" status --porcelain --untracked-files=no)" ]]; then
  echo "Geolith source has tracked local changes; use a clean checkout." >&2
  exit 2
fi
if ! git -C "$LITHOGEN_SRC" rev-parse --git-dir >/dev/null 2>&1; then
  echo "LITHOGEN_SOURCE_DIR must be a Git checkout so the exact commit can be archived." >&2
  exit 2
fi
LITHOGEN_ACTUAL_COMMIT="$(git -C "$LITHOGEN_SRC" rev-parse HEAD)"
if [[ "$LITHOGEN_ACTUAL_COMMIT" != "$LITHOGEN_COMMIT" ]]; then
  echo "lithogen source commit mismatch: expected $LITHOGEN_COMMIT, got $LITHOGEN_ACTUAL_COMMIT" >&2
  exit 2
fi
if [[ -n "$(git -C "$LITHOGEN_SRC" status --porcelain --untracked-files=no)" ]]; then
  echo "lithogen source has tracked local changes; use a clean checkout." >&2
  exit 2
fi

STAGE="$(mktemp -d "${TMPDIR:-/tmp}/nostplay-neo-core-source.XXXXXX")"
trap 'rm -rf "$STAGE"' EXIT
mkdir -p "$STAGE/upstream" "$STAGE/upstream-lithogen" "$STAGE/local" "$OUT_DIR"

git -C "$SRC" archive --format=tar "$COMMIT" | tar -xf - -C "$STAGE/upstream"
git -C "$LITHOGEN_SRC" archive --format=tar "$LITHOGEN_COMMIT" | tar -xf - -C "$STAGE/upstream-lithogen"
cp "$PACKAGE/package.json" "$PACKAGE/README.md" "$PACKAGE/README.zh-CN.md" "$PACKAGE/NOTICE.md" \
  "$PACKAGE/SOURCE.md" "$PACKAGE/THIRD_PARTY_NOTICES.md" "$PACKAGE/LICENSE" \
  "$PACKAGE/UPSTREAM_COMMIT.txt" "$STAGE/local/"
cp -R "$PACKAGE/src" "$PACKAGE/scripts" "$PACKAGE/native" "$PACKAGE/licenses" \
  "$PACKAGE/third_party" "$STAGE/local/"

cat > "$STAGE/SOURCE-MANIFEST.txt" <<MANIFEST
Package: @nostplay/neo-core
Version: $VERSION
Upstream: https://github.com/libretro/geolith-libretro
Commit: $COMMIT
WASM: wasm/neo.wasm
WASM-SHA256: $(awk '{print $1}' "$PACKAGE/wasm/neo.sha256")
Local adapter: local/native/neo_wasm.cpp
Local modification: local/native/emscripten-no-longjmp.patch
Build script: local/scripts/build-wasm.sh
Converter-Upstream: https://github.com/carmiker/lithogen
Converter-Commit: $LITHOGEN_COMMIT
Converter-WASM: wasm/lithogen.wasm
Converter-WASM-SHA256: $(awk '{print $1}' "$PACKAGE/wasm/lithogen.sha256")
Converter wrapper: local/third_party/lithogen/neo_convert_wasm.c
Converter modification: local/third_party/lithogen/zipio-memory.patch
Converter build script: local/scripts/build-lithogen-wasm.sh
Generated: $(date -u +%Y-%m-%dT%H:%M:%SZ)
MANIFEST

tar -czf "$ARCHIVE" -C "$STAGE" .
(
  cd "$OUT_DIR"
  shasum -a 256 "$(basename "$ARCHIVE")" | tee "$(basename "$ARCHIVE").sha256"
)

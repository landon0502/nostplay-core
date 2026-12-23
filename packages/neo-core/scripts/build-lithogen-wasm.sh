#!/usr/bin/env bash
set -euo pipefail

# Module responsibility: build the in-memory lithogen ZIP-to-.neo converter WASM
# from a pinned upstream checkout and emit a verifiable artifact.
PACKAGE="$(cd "$(dirname "$0")/.." && pwd)"
SRC="${LITHOGEN_SOURCE_DIR:-}"
OUT="$PACKAGE/wasm"
BUILD="${LITHOGEN_BUILD_DIR:-$PACKAGE/temp/lithogen-wasm-build}"
EMSDK_DIR="${EMSDK_DIR:-/private/tmp/emsdk}"
EXPECTED_COMMIT="$(tr -d '[:space:]' < "$PACKAGE/third_party/lithogen/UPSTREAM_COMMIT.txt")"

if [[ -z "$SRC" ]]; then
  echo "LITHOGEN_SOURCE_DIR is required." >&2
  echo "Use a full checkout at commit $EXPECTED_COMMIT." >&2
  exit 2
fi
if [[ ! -f "$SRC/src/lithogen.c" || ! -f "$SRC/miniz/miniz.c" ]]; then
  echo "lithogen source not found: $SRC" >&2
  exit 2
fi
if [[ ! -f "$EMSDK_DIR/emsdk_env.sh" ]]; then
  echo "Emscripten SDK not found: $EMSDK_DIR" >&2
  exit 2
fi
if [[ -e "$SRC/.git" ]] && git -C "$SRC" rev-parse --git-dir >/dev/null 2>&1; then
  ACTUAL_COMMIT="$(git -C "$SRC" rev-parse HEAD)"
  if [[ "$ACTUAL_COMMIT" != "$EXPECTED_COMMIT" ]]; then
    echo "lithogen source commit mismatch: expected $EXPECTED_COMMIT, got $ACTUAL_COMMIT" >&2
    exit 2
  fi
  if [[ -n "$(git -C "$SRC" status --porcelain --untracked-files=no)" ]]; then
    echo "lithogen source has tracked local changes; use a clean checkout." >&2
    exit 2
  fi
else
  echo "Warning: source checkout has no Git metadata; cannot verify the pinned commit." >&2
fi

# shellcheck disable=SC1091
source "$EMSDK_DIR/emsdk_env.sh" >/dev/null
command -v emcc >/dev/null || { echo "emcc not on PATH" >&2; exit 2; }
command -v patch >/dev/null || { echo "patch not on PATH" >&2; exit 2; }

STAGE="$BUILD/src"
rm -rf "$STAGE"
mkdir -p "$STAGE" "$BUILD/obj" "$OUT"
tar -C "$SRC" --exclude=.git -cf - . | tar -C "$STAGE" -xf -
patch -p1 -d "$STAGE" < "$PACKAGE/third_party/lithogen/zipio-memory.patch"
cp "$PACKAGE/third_party/lithogen/neo_convert_wasm.c" "$STAGE/src/neo_convert_wasm.c"

SOURCES=(
  src/lithogen.c
  src/games_db.c
  src/meta_db.c
  src/neowrite.c
  src/recipes.c
  src/regions.c
  src/zipio.c
  src/crypt/nc_cmc.c
  src/crypt/nc_cthd.c
  src/crypt/nc_kof2k2.c
  src/crypt/nc_kof2k3bl.c
  src/crypt/nc_kof98.c
  src/crypt/nc_misc.c
  src/crypt/nc_pcm2.c
  src/crypt/nc_pvc.c
  src/crypt/nc_sma.c
  miniz/miniz.c
  src/neo_convert_wasm.c
)

rm -f "$BUILD"/obj/*.o
for f in "${SOURCES[@]}"; do
  obj="$BUILD/obj/${f//\//_}.o"
  echo "CC  $f"
  emcc -O3 -DNDEBUG -ffunction-sections -fdata-sections \
    -I"$STAGE/src" -I"$STAGE/miniz" -I"$STAGE/src/crypt" \
    -std=gnu11 -Wno-unused-function -Wno-unused-variable -Wno-pointer-sign \
    -c "$STAGE/$f" -o "$obj"
done

EXPORTS='["_malloc","_free","_lithogen_wasm_convert","_lithogen_wasm_output_ptr","_lithogen_wasm_output_len","_lithogen_wasm_output_free","_lithogen_wasm_status","_lithogen_wasm_error","_lithogen_wasm_set_count"]'

emcc -O3 --no-entry \
  -sSTANDALONE_WASM=1 \
  -sWASM=1 \
  -sFILESYSTEM=0 \
  -sALLOW_MEMORY_GROWTH=1 \
  -sINITIAL_MEMORY=67108864 \
  -sMAXIMUM_MEMORY=1073741824 \
  -sSTACK_SIZE=4194304 \
  -sSUPPORT_LONGJMP=0 \
  -sERROR_ON_UNDEFINED_SYMBOLS=1 \
  -sEXPORTED_FUNCTIONS="$EXPORTS" \
  -Wl,--gc-sections \
  "$BUILD"/obj/*.o \
  -o "$OUT/lithogen.wasm"

(
  cd "$OUT"
  shasum -a 256 lithogen.wasm | tee lithogen.sha256
)

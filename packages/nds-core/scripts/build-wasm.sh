#!/usr/bin/env bash
set -euo pipefail

# Module responsibility: build an in-memory ROM WASM from pinned melonDS sources and emit a verifiable ABI artifact.
PACKAGE="$(cd "$(dirname "$0")/.." && pwd)"
SRC="${MELONDS_SOURCE_DIR:-}"
OUT="$PACKAGE/wasm"
BUILD="${MELONDS_BUILD_DIR:-$PACKAGE/temp/nds-wasm-build}"
EMSDK_DIR="${EMSDK_DIR:-/private/tmp/emsdk}"
EXPECTED_COMMIT="$(tr -d '[:space:]' < "$PACKAGE/UPSTREAM_COMMIT.txt")"

if [[ -z "$SRC" ]]; then
  echo "MELONDS_SOURCE_DIR is required." >&2
  echo "Use a full checkout at commit $EXPECTED_COMMIT." >&2
  exit 2
fi
if [[ ! -f "$SRC/src/NDS.cpp" || ! -f "$SRC/src/NDS.h" ]]; then
  echo "melonDS source not found: $SRC" >&2
  exit 2
fi
if [[ ! -f "$EMSDK_DIR/emsdk_env.sh" ]]; then
  echo "Emscripten SDK not found: $EMSDK_DIR" >&2
  exit 2
fi

# Only verify the pinned commit when the source directory has its own Git metadata, avoiding an outer repository.
if [[ -e "$SRC/.git" ]] && git -C "$SRC" rev-parse --git-dir >/dev/null 2>&1; then
  ACTUAL_COMMIT="$(git -C "$SRC" rev-parse HEAD)"
  if [[ "$ACTUAL_COMMIT" != "$EXPECTED_COMMIT" ]]; then
    echo "melonDS source commit mismatch: expected $EXPECTED_COMMIT, got $ACTUAL_COMMIT" >&2
    exit 2
  fi
  if [[ -n "$(git -C "$SRC" status --porcelain --untracked-files=no)" ]]; then
    echo "melonDS source has tracked local changes; use a clean checkout." >&2
    exit 2
  fi
else
  echo "Warning: source checkout has no Git metadata; cannot verify the pinned commit." >&2
fi

# shellcheck disable=SC1091
source "$EMSDK_DIR/emsdk_env.sh" >/dev/null
command -v em++ >/dev/null || { echo "em++ not on PATH" >&2; exit 2; }
command -v emcmake >/dev/null || { echo "emcmake not on PATH" >&2; exit 2; }

mkdir -p "$BUILD" "$OUT"

(
  cd "$BUILD"
  emcmake cmake "$SRC" -G Ninja \
    -DCMAKE_POLICY_VERSION_MINIMUM=3.5 \
    -DCMAKE_BUILD_TYPE=Release \
    -DBUILD_QT_SDL=OFF \
    -DENABLE_JIT=OFF \
    -DENABLE_OGLRENDERER=OFF \
    -DENABLE_GDBSTUB=OFF \
    -DENABLE_LTO_RELEASE=OFF \
    -DENABLE_LTO=OFF \
    -DCMAKE_C_FLAGS="-O3 -DNDEBUG -include stdlib.h" \
    -DCMAKE_CXX_FLAGS="-O3 -DNDEBUG -Wno-invalid-offsetof -include stdlib.h -include cstdlib"
  cmake --build . --target core --parallel "${NDS_BUILD_JOBS:-4}"
)

em++ -O3 -std=gnu++17 -DNDEBUG -Wno-invalid-offsetof \
  -I"$SRC/src" \
  -I"$BUILD/src" \
  -I"$SRC/src/teakra/include" \
  -I"$SRC/include" \
  -c "$PACKAGE/native/nds_wasm.cpp" \
  -o "$BUILD/nds_wasm.o"

EXPORTS='["_malloc","_free","_nds_wasm_init","_nds_wasm_dispose","_nds_wasm_load_bios","_nds_wasm_set_datetime","_nds_wasm_load_rom","_nds_wasm_reset","_nds_wasm_set_player_buttons","_nds_wasm_set_touch","_nds_wasm_set_lid_closed","_nds_wasm_run_frame","_nds_wasm_framebuffer_ptr","_nds_wasm_framebuffer_len","_nds_wasm_framebuffer_width","_nds_wasm_framebuffer_height","_nds_wasm_audio_ptr","_nds_wasm_audio_len","_nds_wasm_audio_sample_rate","_nds_wasm_audio_channels","_nds_wasm_system_type","_nds_wasm_capture_state","_nds_wasm_state_ptr","_nds_wasm_state_len","_nds_wasm_restore_state","_nds_wasm_battery_ptr","_nds_wasm_battery_len","_nds_wasm_load_battery","_nds_wasm_cheat_abi_version","_nds_wasm_cheats_apply","_nds_wasm_cheats_clear"]'

em++ -O3 -std=gnu++17 --no-entry \
  -sSTANDALONE_WASM=1 \
  -sWASM=1 \
  -sFILESYSTEM=0 \
  -sALLOW_MEMORY_GROWTH=1 \
  -sINITIAL_MEMORY=67108864 \
  -sMAXIMUM_MEMORY=1073741824 \
  -sSTACK_SIZE=4194304 \
  -sERROR_ON_UNDEFINED_SYMBOLS=1 \
  -sEXPORTED_FUNCTIONS="$EXPORTS" \
  "$BUILD/nds_wasm.o" \
  "$BUILD/src/libcore.a" \
  "$BUILD/src/teakra/src/libteakra.a" \
  -lm \
  -o "$OUT/nds.wasm"

(
  cd "$OUT"
  shasum -a 256 nds.wasm | tee nds.sha256
)

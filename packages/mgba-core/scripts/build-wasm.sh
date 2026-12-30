#!/usr/bin/env bash
set -euo pipefail

# Module responsibility: build an in-memory ROM WASM from pinned mGBA sources and emit a verifiable ABI artifact.
PACKAGE="$(cd "$(dirname "$0")/.." && pwd)"
SRC="${MGBA_SOURCE_DIR:-}"
OUT="$PACKAGE/wasm"
BUILD="${MGBA_BUILD_DIR:-$PACKAGE/temp/mgba-wasm-build}"
EMSDK_DIR="${EMSDK_DIR:-/private/tmp/emsdk}"
EXPECTED_COMMIT="$(tr -d '[:space:]' < "$PACKAGE/UPSTREAM_COMMIT.txt")"
# 初始与最大线性内存（MiB）：默认初始 64MiB、最大 128MiB，兼容微信 WXWebAssembly 内存上限并容纳 32MiB GBA ROM 按需增长。
WASM_INITIAL_MEMORY_MB="${MGBA_WASM_INITIAL_MEMORY_MB:-64}"
WASM_MAXIMUM_MEMORY_MB="${MGBA_WASM_MAXIMUM_MEMORY_MB:-128}"
if ! [[ "$WASM_INITIAL_MEMORY_MB" =~ ^[0-9]+$ ]] || (( WASM_INITIAL_MEMORY_MB < 16 || WASM_INITIAL_MEMORY_MB > 1024 )); then
  echo "MGBA_WASM_INITIAL_MEMORY_MB must be an integer between 16 and 1024 (got: $WASM_INITIAL_MEMORY_MB)" >&2
  exit 2
fi
if ! [[ "$WASM_MAXIMUM_MEMORY_MB" =~ ^[0-9]+$ ]] || (( WASM_MAXIMUM_MEMORY_MB < WASM_INITIAL_MEMORY_MB || WASM_MAXIMUM_MEMORY_MB > 2048 )); then
  echo "MGBA_WASM_MAXIMUM_MEMORY_MB must be an integer >= MGBA_WASM_INITIAL_MEMORY_MB and <= 2048 (got: $WASM_MAXIMUM_MEMORY_MB)" >&2
  exit 2
fi
WASM_INITIAL_MEMORY=$(( WASM_INITIAL_MEMORY_MB * 1024 * 1024 ))
WASM_MAXIMUM_MEMORY=$(( WASM_MAXIMUM_MEMORY_MB * 1024 * 1024 ))

if [[ -z "$SRC" ]]; then
  echo "MGBA_SOURCE_DIR is required." >&2
  echo "Use a full checkout at commit $EXPECTED_COMMIT." >&2
  exit 2
fi
if [[ ! -f "$SRC/src/core/core.c" || ! -f "$SRC/include/mgba/core/core.h" ]]; then
  echo "mGBA source not found: $SRC" >&2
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
    echo "mGBA source commit mismatch: expected $EXPECTED_COMMIT, got $ACTUAL_COMMIT" >&2
    exit 2
  fi
  if [[ -n "$(git -C "$SRC" status --porcelain --untracked-files=no)" ]]; then
    echo "mGBA source has tracked local changes; use a clean checkout." >&2
    exit 2
  fi
else
  echo "Warning: source checkout has no Git metadata; cannot verify the pinned commit." >&2
fi

# shellcheck disable=SC1091
source "$EMSDK_DIR/emsdk_env.sh" >/dev/null
command -v em++ >/dev/null || { echo "em++ not on PATH" >&2; exit 2; }
command -v emcmake >/dev/null || { echo "emcmake not on PATH" >&2; exit 2; }

COMMON_FLAGS=(
  -O3
  -DNDEBUG
  -D_GNU_SOURCE
  -DDISABLE_THREADING
  -DMGBA_STANDALONE
  -DMINIMAL_CORE=2
)

mkdir -p "$BUILD" "$OUT"

(
  cd "$BUILD"
  emcmake cmake "$SRC" -G Ninja \
    -DCMAKE_POLICY_VERSION_MINIMUM=3.5 \
    -DLIBMGBA_ONLY=ON \
    -DBUILD_STATIC=ON \
    -DBUILD_SHARED=OFF \
    -DM_CORE_GBA=ON \
    -DM_CORE_GB=ON \
    -DMINIMAL_CORE=2 \
    -DDISABLE_DEPS=ON \
    -DCMAKE_BUILD_TYPE=Release \
    -DCMAKE_C_FLAGS="${COMMON_FLAGS[*]}" \
    -DCMAKE_CXX_FLAGS="${COMMON_FLAGS[*]}" \
    -DHAVE_PTHREAD=OFF \
    -DHAVE_PTHREAD_H=OFF \
    -DUSE_PTHREADS=OFF
  cmake --build . --target mgba --parallel "${MGBA_BUILD_JOBS:-4}"
)

em++ "${COMMON_FLAGS[@]}" -std=c++17 \
  -I"$SRC/include" \
  -I"$SRC/src" \
  -I"$BUILD/include" \
  -c "$PACKAGE/native/mgba_wasm.cpp" \
  -o "$BUILD/mgba_wasm.o"

EXPORTS='["_malloc","_free","_mgba_wasm_init","_mgba_wasm_load_bios","_mgba_wasm_load_rom","_mgba_wasm_reset","_mgba_wasm_set_player_buttons","_mgba_wasm_run_frame","_mgba_wasm_framebuffer_ptr","_mgba_wasm_framebuffer_len","_mgba_wasm_framebuffer_width","_mgba_wasm_framebuffer_height","_mgba_wasm_audio_ptr","_mgba_wasm_audio_len","_mgba_wasm_audio_sample_rate","_mgba_wasm_audio_channels","_mgba_wasm_system_type","_mgba_wasm_capture_state","_mgba_wasm_state_ptr","_mgba_wasm_state_len","_mgba_wasm_restore_state","_mgba_wasm_battery_ptr","_mgba_wasm_battery_len","_mgba_wasm_load_battery","_mgba_wasm_cheat_abi_version","_mgba_wasm_cheats_apply","_mgba_wasm_cheats_clear","_mgba_wasm_dispose"]'

em++ -O3 -std=c++17 --no-entry \
  -sSTANDALONE_WASM=1 \
  -sWASM=1 \
  -sFILESYSTEM=0 \
  -sALLOW_MEMORY_GROWTH=1 \
  -sINITIAL_MEMORY=${WASM_INITIAL_MEMORY} \
  -sMAXIMUM_MEMORY=${WASM_MAXIMUM_MEMORY} \
  -sSTACK_SIZE=1048576 \
  -sERROR_ON_UNDEFINED_SYMBOLS=1 \
  -sEXPORTED_FUNCTIONS="$EXPORTS" \
  "$BUILD/mgba_wasm.o" \
  "$BUILD/libmgba.a" \
  -o "$OUT/mgba.wasm"

(
  cd "$OUT"
  shasum -a 256 mgba.wasm | tee mgba.sha256
)

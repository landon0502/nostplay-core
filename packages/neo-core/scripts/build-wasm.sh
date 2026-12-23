#!/usr/bin/env bash
set -euo pipefail

# Module responsibility: build an in-memory ROM WASM from pinned Geolith sources and emit a verifiable artifact.
PACKAGE="$(cd "$(dirname "$0")/.." && pwd)"
SRC="${GEOLITH_SOURCE_DIR:-}"
OUT="$PACKAGE/wasm"
BUILD="${GEOLITH_BUILD_DIR:-$PACKAGE/temp/neo-wasm-build}"
EMSDK_DIR="${EMSDK_DIR:-/private/tmp/emsdk}"
EXPECTED_COMMIT="$(tr -d '[:space:]' < "$PACKAGE/UPSTREAM_COMMIT.txt")"

if [[ -z "$SRC" ]]; then
  echo "GEOLITH_SOURCE_DIR is required." >&2
  echo "Use a full checkout at commit $EXPECTED_COMMIT." >&2
  exit 2
fi
if [[ ! -f "$SRC/src/geo.c" || ! -f "$SRC/src/geo_neo.c" ]]; then
  echo "Geolith source not found: $SRC" >&2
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
    echo "Geolith source commit mismatch: expected $EXPECTED_COMMIT, got $ACTUAL_COMMIT" >&2
    exit 2
  fi
  if [[ -n "$(git -C "$SRC" status --porcelain --untracked-files=no)" ]]; then
    echo "Geolith source has tracked local changes; use a clean checkout." >&2
    exit 2
  fi
else
  echo "Warning: source checkout has no Git metadata; cannot verify the pinned commit." >&2
fi

# shellcheck disable=SC1091
source "$EMSDK_DIR/emsdk_env.sh" >/dev/null
command -v em++ >/dev/null || { echo "em++ not on PATH" >&2; exit 2; }
command -v patch >/dev/null || { echo "patch not on PATH" >&2; exit 2; }

STAGE="$BUILD/src"
if [[ ! -f "$STAGE/src/geo.c" ]]; then
  rm -rf "$STAGE"
  mkdir -p "$STAGE"
  tar -C "$SRC" --exclude=.git -cf - . | tar -C "$STAGE" -xf -
fi
# Local modification: remove Musashi's setjmp/longjmp bus-error trap (standalone WASM does not support JS longjmp).
if [[ ! -f "$STAGE/.emscripten-patched" ]]; then
  patch -p1 -d "$STAGE" < "$PACKAGE/native/emscripten-no-longjmp.patch"
  touch "$STAGE/.emscripten-patched"
fi

FLAGS=(
  -O3 -DNDEBUG
  -DHAVE_ZLIB -DHAVE_7ZIP -DHAVE_DR_FLAC -DHAVE_FLAC -DHAVE_ZSTD
  -DZSTD_DISABLE_ASM -DHAVE_CHDR
  -I"$STAGE/deps"
  -I"$STAGE/deps/libretro-common/include"
  -I"$STAGE/deps/miniz"
  -I"$STAGE/deps/lzma/include"
  -I"$STAGE/deps/zstd/lib"
  -I"$STAGE/src"
  -I"$STAGE/libretro"
)

C=(
  deps/miniz/miniz.c
  deps/speex/resample.c
  deps/zstd/lib/common/entropy_common.c
  deps/zstd/lib/common/error_private.c
  deps/zstd/lib/common/fse_decompress.c
  deps/zstd/lib/common/zstd_common.c
  deps/zstd/lib/common/xxhash.c
  deps/zstd/lib/decompress/huf_decompress.c
  deps/zstd/lib/decompress/zstd_ddict.c
  deps/zstd/lib/decompress/zstd_decompress.c
  deps/zstd/lib/decompress/zstd_decompress_block.c
  src/geo.c
  src/geo_cd.c
  src/geo_chd.c
  src/geo_cue.c
  src/geo_disc.c
  src/geo_lc8951.c
  src/geo_lspc.c
  src/geo_m68k.c
  src/geo_memcard.c
  src/geo_mixer.c
  src/geo_neo.c
  src/geo_rtc.c
  src/geo_serial.c
  src/geo_vfs.c
  src/geo_ymfm.c
  src/geo_z80.c
  src/m68k/m68kcpu.c
  src/m68k/m68kops.c
  src/ymfm/ymfm_adpcm.c
  src/ymfm/ymfm_opn.c
  src/ymfm/ymfm_ssg.c
  src/z80/z80.c
)

mkdir -p "$BUILD/obj" "$OUT"

for f in "${C[@]}"; do
  obj="$BUILD/obj/${f//\//_}.o"
  if [[ -f "$obj" && "$obj" -nt "$STAGE/$f" && "$obj" -nt "$STAGE/.emscripten-patched" && "$obj" -nt "$PACKAGE/native/neo_wasm.cpp" ]]; then
    continue
  fi
  echo "CC  $f"
  emcc "${FLAGS[@]}" -std=gnu11 -Wno-unused-function -Wno-unused-variable -Wno-pointer-sign -c "$STAGE/$f" -o "$obj"
done

em++ "${FLAGS[@]}" -std=gnu++17 -c "$PACKAGE/native/neo_wasm.cpp" -o "$BUILD/obj/neo_wasm.o"
emar rcs "$BUILD/libgeo.a" "$BUILD"/obj/*.o

EXPORTS='["_malloc","_free","_neo_wasm_init","_neo_wasm_dispose","_neo_wasm_set_system","_neo_wasm_set_region","_neo_wasm_load_rom","_neo_wasm_reset","_neo_wasm_set_player_buttons","_neo_wasm_run_frame","_neo_wasm_framebuffer_ptr","_neo_wasm_framebuffer_len","_neo_wasm_framebuffer_width","_neo_wasm_framebuffer_height","_neo_wasm_audio_ptr","_neo_wasm_audio_len","_neo_wasm_audio_sample_rate","_neo_wasm_audio_channels","_neo_wasm_system_type","_neo_wasm_frame_rate_milli","_neo_wasm_capture_state","_neo_wasm_state_ptr","_neo_wasm_state_len","_neo_wasm_restore_state","_neo_wasm_battery_ptr","_neo_wasm_battery_len","_neo_wasm_load_battery"]'

em++ -O3 -std=gnu++17 --no-entry \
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
  "$BUILD/obj/neo_wasm.o" \
  "$BUILD/libgeo.a" \
  -lm \
  -o "$OUT/neo.wasm"

(
  cd "$OUT"
  shasum -a 256 neo.wasm | tee neo.sha256
)

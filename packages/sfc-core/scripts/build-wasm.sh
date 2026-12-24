#!/usr/bin/env bash
set -euo pipefail

# Module responsibility: build an in-memory ROM WASM from pinned PocketSNES
# (libretro snes9x2002) sources and emit a verifiable artifact.
PACKAGE="$(cd "$(dirname "$0")/.." && pwd)"
SRC="${SNES9X2002_SOURCE_DIR:-${SNES_SOURCE_DIR:-}}"
OUT="$PACKAGE/wasm"
BUILD="${SNES9X2002_BUILD_DIR:-$PACKAGE/temp/snes-wasm-build}"
EMSDK_DIR="${EMSDK_DIR:-/private/tmp/emsdk}"
EXPECTED_COMMIT="$(tr -d '[:space:]' < "$PACKAGE/UPSTREAM_COMMIT.txt")"

if [[ -z "$SRC" ]]; then
  echo "SNES9X2002_SOURCE_DIR is required." >&2
  echo "Use a full checkout at commit $EXPECTED_COMMIT." >&2
  exit 2
fi
if [[ ! -f "$SRC/libretro/libretro.c" || ! -f "$SRC/src/memmap.c" ]]; then
  echo "snes9x2002 source not found: $SRC" >&2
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
    echo "snes9x2002 source commit mismatch: expected $EXPECTED_COMMIT, got $ACTUAL_COMMIT" >&2
    exit 2
  fi
  if [[ -n "$(git -C "$SRC" status --porcelain --untracked-files=no)" ]]; then
    echo "snes9x2002 source has tracked local changes; use a clean checkout." >&2
    exit 2
  fi
else
  echo "Warning: source checkout has no Git metadata; cannot verify the pinned commit." >&2
fi

# shellcheck disable=SC1091
source "$EMSDK_DIR/emsdk_env.sh" >/dev/null
command -v emcc >/dev/null || { echo "emcc not on PATH" >&2; exit 2; }
command -v em++ >/dev/null || { echo "em++ not on PATH" >&2; exit 2; }

# Stage a clean tree at the pinned revision and apply local compatibility fixes.
# The upstream checkout is never modified.
STAGE="$BUILD/src"
PATCH="$PACKAGE/third_party/snes9x2002/pocket-snes-wasm.patch"
rm -rf "$STAGE"
mkdir -p "$STAGE"
if git -C "$SRC" rev-parse --git-dir >/dev/null 2>&1; then
  git -C "$SRC" archive --format=tar HEAD | tar -xf - -C "$STAGE"
else
  (cd "$SRC" && tar --exclude=.git -cf - .) | tar -xf - -C "$STAGE"
fi
if [[ -f "$PATCH" ]]; then
  echo "Applying local snes9x2002 patch"
  patch -p1 -d "$STAGE" < "$PATCH"
fi

FLAGS=(
  -O3 -DNDEBUG
  -flto
  -ffunction-sections -fdata-sections
  -DHAVE_STRINGS_H -DHAVE_STDINT_H -DHAVE_INTTYPES_H
  -D__LIBRETRO__ -DUSE_SA1 -D__OLD_RASTER_FX__ -DLAGFIX
  -fomit-frame-pointer -fno-strict-aliasing
  -I"$STAGE"
  -I"$STAGE/libretro"
  -I"$STAGE/libretro/libretro-common/include"
  -I"$STAGE/src"
)

C=(
  src/apu.c
  src/apuaux.c
  src/c4.c
  src/c4emu.c
  src/cheats.c
  src/cheats2.c
  src/clip.c
  src/data.c
  src/dsp1.c
  src/fxemu.c
  src/fxinst.c
  src/globals.c
  src/dma.c
  src/memmap.c
  src/cpu.c
  src/cpuexec.c
  src/cpuops.c
  src/sa1.c
  src/sa1cpu.c
  src/sdd1.c
  src/sdd1emu.c
  src/snapshot.c
  src/soundux.c
  src/spc700.c
  src/srtc.c
  src/ppu_.c
  src/gfx.c
  src/tile.c
  libretro/libretro.c
  libretro/libretro-common/streams/memory_stream.c
)

mkdir -p "$BUILD/obj" "$OUT"

compile_one() {
  local file="$1"
  local obj="$BUILD/obj/${file//\//_}.o"
  if [[ -f "$obj" && "$obj" -nt "$STAGE/$file" && "$obj" -nt "$PACKAGE/native/snes_wasm.cpp" ]]; then
    return
  fi
  echo "Compiling $file"
  emcc "${FLAGS[@]}" -std=gnu11 \
    -Wno-unused-parameter -Wno-parentheses -Wno-write-strings -Wno-comment \
    -c "$STAGE/$file" -o "$obj"
}

for f in "${C[@]}"; do
  compile_one "$f"
done

em++ "${FLAGS[@]}" -fno-exceptions -fno-rtti -std=gnu++11 \
  -Wno-unused-parameter -Wno-missing-field-initializers \
  -c "$PACKAGE/native/snes_wasm.cpp" -o "$BUILD/obj/snes_wasm.o"
emar rcs "$BUILD/libsnes.a" "$BUILD"/obj/*.o

EXPORTS='["_malloc","_free","_snes_wasm_init","_snes_wasm_dispose","_snes_wasm_load_rom","_snes_wasm_reset","_snes_wasm_set_player_buttons","_snes_wasm_run_frame","_snes_wasm_framebuffer_ptr","_snes_wasm_framebuffer_len","_snes_wasm_framebuffer_width","_snes_wasm_framebuffer_height","_snes_wasm_audio_ptr","_snes_wasm_audio_len","_snes_wasm_audio_sample_rate","_snes_wasm_audio_channels","_snes_wasm_region","_snes_wasm_frame_rate_micro","_snes_wasm_capture_state","_snes_wasm_state_ptr","_snes_wasm_state_len","_snes_wasm_restore_state","_snes_wasm_battery_ptr","_snes_wasm_battery_len","_snes_wasm_load_battery","_snes_wasm_rtc_ptr","_snes_wasm_rtc_len","_snes_wasm_load_rtc","_snes_wasm_cheat_abi_version","_snes_wasm_cheats_apply","_snes_wasm_cheats_clear"]'

em++ -O3 -flto -std=gnu++11 --no-entry \
  -Wl,--gc-sections \
  -sSTANDALONE_WASM=1 \
  -sWASM=1 \
  -sFILESYSTEM=0 \
  -sALLOW_MEMORY_GROWTH=0 \
  -sINITIAL_MEMORY=67108864 \
  -sSTACK_SIZE=1048576 \
  -sSUPPORT_LONGJMP=0 \
  -sERROR_ON_UNDEFINED_SYMBOLS=1 \
  -sEXPORTED_FUNCTIONS="$EXPORTS" \
  "$BUILD/obj/snes_wasm.o" \
  "$BUILD/libsnes.a" \
  -lm \
  -o "$OUT/snes.wasm"

(
  cd "$OUT"
  shasum -a 256 snes.wasm | tee snes.sha256
)

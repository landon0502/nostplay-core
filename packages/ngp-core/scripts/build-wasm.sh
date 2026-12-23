#!/usr/bin/env bash
set -euo pipefail

# Module responsibility: build an in-memory ROM WASM from pinned Beetle NGP sources and emit a verifiable artifact.
PACKAGE="$(cd "$(dirname "$0")/.." && pwd)"
SRC="${NGP_SOURCE_DIR:-}"
OUT="$PACKAGE/wasm"
BUILD="${NGP_BUILD_DIR:-$PACKAGE/temp/ngp-wasm-build}"
EMSDK_DIR="${EMSDK_DIR:-/private/tmp/emsdk}"
EXPECTED_COMMIT="$(tr -d '[:space:]' < "$PACKAGE/UPSTREAM_COMMIT.txt")"

if [[ -z "$SRC" ]]; then
  echo "NGP_SOURCE_DIR is required." >&2
  echo "Use a full checkout at commit $EXPECTED_COMMIT." >&2
  exit 2
fi
if [[ ! -f "$SRC/libretro.c" || ! -f "$SRC/mednafen/ngp/neopop.h" ]]; then
  echo "Beetle NGP source not found: $SRC" >&2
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
    echo "Beetle NGP source commit mismatch: expected $EXPECTED_COMMIT, got $ACTUAL_COMMIT" >&2
    exit 2
  fi
  if [[ -n "$(git -C "$SRC" status --porcelain --untracked-files=no)" ]]; then
    echo "Beetle NGP source has tracked local changes; use a clean checkout." >&2
    exit 2
  fi
else
  echo "Warning: source checkout has no Git metadata; cannot verify the pinned commit." >&2
fi

# shellcheck disable=SC1091
source "$EMSDK_DIR/emsdk_env.sh" >/dev/null
command -v em++ >/dev/null || { echo "em++ not on PATH" >&2; exit 2; }

FLAGS=(
  -O3 -DNDEBUG
  -D__LIBRETRO__ -DMEDNAFEN_VERSION_NUMERIC=931 -DSTDC_HEADERS
  -D__STDC_LIMIT_MACROS -DINLINE=inline -DNEED_BPP=16 -DNEED_BLIP=1
  -DFRONTEND_SUPPORTS_RGB565 -DLOAD_FROM_MEMORY -DWANT_16BPP
  -I"$SRC"
  -I"$SRC/mednafen"
  -I"$SRC/mednafen/include"
  -I"$SRC/mednafen/intl"
  -I"$SRC/mednafen/hw_sound"
  -I"$SRC/mednafen/hw_cpu"
  -I"$SRC/mednafen/hw_misc"
  -I"$SRC/libretro-common/include"
)

CPP=(
  mednafen/ngp/sound.cpp
  mednafen/ngp/T6W28_Apu.cpp
  mednafen/sound/Blip_Buffer.cpp
  mednafen/mempatcher.cpp
  mednafen/sound/Stereo_Buffer.cpp
)

C=(
  mednafen/ngp/biosHLE.c
  mednafen/ngp/bios.c
  mednafen/ngp/flash.c
  mednafen/ngp/dma.c
  mednafen/ngp/gfx.c
  mednafen/ngp/interrupt.c
  mednafen/ngp/mem.c
  mednafen/ngp/rom.c
  mednafen/ngp/rtc.c
  mednafen/ngp/TLCS-900h/TLCS900h_interpret.c
  mednafen/ngp/TLCS-900h/TLCS900h_interpret_dst.c
  mednafen/ngp/TLCS-900h/TLCS900h_interpret_reg.c
  mednafen/ngp/TLCS-900h/TLCS900h_interpret_single.c
  mednafen/ngp/TLCS-900h/TLCS900h_interpret_src.c
  mednafen/ngp/TLCS-900h/TLCS900h_registers.c
  mednafen/hw_cpu/z80-fuse/z80_ops.c
  mednafen/hw_cpu/z80-fuse/z80.c
  mednafen/ngp/Z80_interface.c
  mednafen/state.c
  mednafen/settings.c
  libretro.c
  libretro-common/streams/file_stream.c
  libretro-common/compat/fopen_utf8.c
  libretro-common/compat/compat_strl.c
  libretro-common/compat/compat_snprintf.c
  libretro-common/encodings/encoding_utf.c
  libretro-common/vfs/vfs_implementation.c
  libretro-common/file/file_path.c
  libretro-common/time/rtime.c
  libretro-common/string/stdstring.c
  libretro-common/compat/compat_posix_string.c
)

mkdir -p "$BUILD/obj" "$OUT"

compile_one() {
  local compiler="$1" std="$2" file="$3"
  local obj="$BUILD/obj/${file//\//_}.o"
  if [[ -f "$obj" && "$obj" -nt "$SRC/$file" && "$obj" -nt "$PACKAGE/native/ngp_wasm.cpp" ]]; then
    return
  fi
  echo "Compiling $file"
  "$compiler" "${FLAGS[@]}" -std="$std" -c "$SRC/$file" -o "$obj"
}

for f in "${CPP[@]}"; do
  compile_one em++ gnu++11 "$f"
done
for f in "${C[@]}"; do
  compile_one emcc gnu11 "$f"
done

em++ "${FLAGS[@]}" -std=gnu++17 -c "$PACKAGE/native/ngp_wasm.cpp" -o "$BUILD/obj/ngp_wasm.o"
emar rcs "$BUILD/libngp.a" "$BUILD"/obj/*.o

EXPORTS='["_malloc","_free","_ngp_wasm_init","_ngp_wasm_dispose","_ngp_wasm_load_rom","_ngp_wasm_reset","_ngp_wasm_set_player_buttons","_ngp_wasm_run_frame","_ngp_wasm_framebuffer_ptr","_ngp_wasm_framebuffer_len","_ngp_wasm_framebuffer_width","_ngp_wasm_framebuffer_height","_ngp_wasm_audio_ptr","_ngp_wasm_audio_len","_ngp_wasm_audio_sample_rate","_ngp_wasm_audio_channels","_ngp_wasm_system_type","_ngp_wasm_capture_state","_ngp_wasm_state_ptr","_ngp_wasm_state_len","_ngp_wasm_restore_state","_ngp_wasm_capture_battery","_ngp_wasm_battery_ptr","_ngp_wasm_battery_len","_ngp_wasm_load_battery"]'

em++ -O3 -std=gnu++17 --no-entry \
  -sSTANDALONE_WASM=1 \
  -sWASM=1 \
  -sFILESYSTEM=0 \
  -sALLOW_MEMORY_GROWTH=0 \
  -sINITIAL_MEMORY=33554432 \
  -sSTACK_SIZE=1048576 \
  -sERROR_ON_UNDEFINED_SYMBOLS=1 \
  -sEXPORTED_FUNCTIONS="$EXPORTS" \
  "$BUILD/libngp.a" \
  -lm \
  -o "$OUT/ngp.wasm"

(
  cd "$OUT"
  shasum -a 256 ngp.wasm | tee ngp.sha256
)

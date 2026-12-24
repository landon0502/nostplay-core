#!/usr/bin/env bash
set -euo pipefail

# Module responsibility: build an in-memory ROM WASM from pinned Snes9x sources and emit a verifiable artifact.
PACKAGE="$(cd "$(dirname "$0")/.." && pwd)"
SRC="${SNES_SOURCE_DIR:-}"
OUT="$PACKAGE/wasm"
BUILD="${SNES_BUILD_DIR:-$PACKAGE/temp/snes-wasm-build}"
EMSDK_DIR="${EMSDK_DIR:-/private/tmp/emsdk}"
EXPECTED_COMMIT="$(tr -d '[:space:]' < "$PACKAGE/UPSTREAM_COMMIT.txt")"

if [[ -z "$SRC" ]]; then
  echo "SNES_SOURCE_DIR is required." >&2
  echo "Use a full checkout at commit $EXPECTED_COMMIT." >&2
  exit 2
fi
if [[ ! -f "$SRC/libretro/libretro.cpp" || ! -f "$SRC/memmap.cpp" ]]; then
  echo "Snes9x source not found: $SRC" >&2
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
    echo "Snes9x source commit mismatch: expected $EXPECTED_COMMIT, got $ACTUAL_COMMIT" >&2
    exit 2
  fi
  if [[ -n "$(git -C "$SRC" status --porcelain --untracked-files=no)" ]]; then
    echo "Snes9x source has tracked local changes; use a clean checkout." >&2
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
  -flto
  -ffunction-sections -fdata-sections
  -D__LIBRETRO__ -DALLOW_CPU_OVERCLOCK -DSKIP_STDIO_REDEFINES
  -DRETRO_ATOMIC_FORCE_VOLATILE
  -fno-strict-aliasing -fno-exceptions -fno-rtti
  -I"$SRC"
  -I"$SRC/libretro"
  -I"$SRC/libretro/libretro-common/include"
  -I"$SRC/apu"
  -I"$SRC/apu/bapu"
  -I"$SRC/filter"
)

C=(
  c4emu.c
  msu1.c
  zipfile.c
  srtc.c
  obc1.c
  bsflash.c
  tile.c
  bsx.c
  spc7110.c
  fxemu.c
  sdd1.c
  seta.c
  sa1hw.c
  dsp.c
  filter/snes_ntsc.c
  libretro/libretro-common/compat/compat_posix_string.c
  libretro/libretro-common/compat/compat_strcasestr.c
  libretro/libretro-common/compat/compat_snprintf.c
  libretro/libretro-common/compat/compat_strl.c
  libretro/libretro-common/compat/fopen_utf8.c
  libretro/libretro-common/encodings/encoding_utf.c
  libretro/libretro-common/encodings/encoding_crc32.c
  libretro/libretro-common/encodings/encoding_deflate.c
  libretro/libretro-common/features/features_cpu.c
  libretro/libretro-common/file/file_path.c
  libretro/libretro-common/file/file_path_io.c
  libretro/libretro-common/streams/file_stream.c
  libretro/libretro-common/streams/file_stream_transforms.c
  libretro/libretro-common/string/rstrtod.c
  libretro/libretro-common/string/stdstring.c
  libretro/libretro-common/time/rtime.c
  libretro/libretro-common/vfs/vfs_implementation.c
  libretro/libretro-common/vfs/vfs_hybrid.c
  libretro/libretro-common/file/retro_dirent.c
)

CPP=(
  apu/apu.cpp
  apu/bapu/dsp/sdsp.cpp
  apu/bapu/smp/smp.cpp
  apu/bapu/smp/smp_state.cpp
  cheats2.cpp
  clip.cpp
  controls.cpp
  cpu.cpp
  cpuexec.cpp
  cpuops.cpp
  crosshairs.cpp
  dma.cpp
  gfx.cpp
  globals.cpp
  loadzip.cpp
  memmap.cpp
  ppu.cpp
  sa1.cpp
  sa1cpu.cpp
  snapshot.cpp
  sha256.cpp
  bml.cpp
  fscompat.cpp
  libretro/libretro.cpp
)

mkdir -p "$BUILD/obj" "$OUT"

compile_one() {
  local compiler="$1" std="$2" file="$3"
  local obj="$BUILD/obj/${file//\//_}.o"
  if [[ -f "$obj" && "$obj" -nt "$SRC/$file" && "$obj" -nt "$PACKAGE/native/snes_wasm.cpp" ]]; then
    return
  fi
  echo "Compiling $file"
  "$compiler" "${FLAGS[@]}" -std="$std" -Wno-unused-parameter -Wno-missing-field-initializers -c "$SRC/$file" -o "$obj"
}

for f in "${C[@]}"; do
  compile_one emcc gnu11 "$f"
done
for f in "${CPP[@]}"; do
  compile_one em++ gnu++11 "$f"
done

em++ "${FLAGS[@]}" -std=gnu++11 -Wno-unused-parameter -Wno-missing-field-initializers \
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

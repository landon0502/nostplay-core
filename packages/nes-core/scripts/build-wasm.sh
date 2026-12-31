#!/usr/bin/env bash
set -euo pipefail

# Module responsibility: build an in-memory ROM WASM from pinned FCEUX sources and emit a verifiable ABI artifact.
PACKAGE="$(cd "$(dirname "$0")/.." && pwd)"
SRC="${FCEUX_SOURCE_DIR:-}"
OUT="$PACKAGE/wasm"
BUILD="${FCEUX_BUILD_DIR:-$PACKAGE/temp/fceux-wasm-build}"
EMSDK_DIR="${EMSDK_DIR:-/private/tmp/emsdk}"
EXPECTED_COMMIT="$(tr -d '[:space:]' < "$PACKAGE/UPSTREAM_COMMIT.txt")"

if [[ -z "$SRC" ]]; then
  echo "FCEUX_SOURCE_DIR is required." >&2
  echo "Use a full checkout at commit $EXPECTED_COMMIT." >&2
  exit 2
fi
if [[ ! -f "$SRC/src/drivers/libretro/libretro.cpp" ]]; then
  echo "FCEUX source not found: $SRC" >&2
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
    echo "FCEUX source commit mismatch: expected $EXPECTED_COMMIT, got $ACTUAL_COMMIT" >&2
    exit 2
  fi
  if [[ -n "$(git -C "$SRC" status --porcelain --untracked-files=no)" ]]; then
    echo "FCEUX source has tracked local changes; use a clean checkout." >&2
    exit 2
  fi
else
  echo "Warning: source checkout has no Git metadata; cannot verify the pinned commit." >&2
fi

# shellcheck disable=SC1091
source "$EMSDK_DIR/emsdk_env.sh" >/dev/null
command -v em++ >/dev/null || { echo "em++ not on PATH" >&2; exit 2; }

mkdir -p "$BUILD/obj" "$OUT"
cp "$PACKAGE/native/fceux_wasm.cpp" "$SRC/src/drivers/libretro/fceux_wasm.cpp"

# Patch file.cpp with the in-memory ROM hook for the build, then restore the checkout on exit.
PATCH_FILE="$PACKAGE/native/fceux_wasm_memory_rom.patch"
apply_upstream_patch() {
  if git -C "$SRC" apply --reverse --check "$PATCH_FILE" >/dev/null 2>&1; then
    return 0
  fi
  git -C "$SRC" apply "$PATCH_FILE"
}
revert_upstream_patch() {
  if git -C "$SRC" apply --reverse --check "$PATCH_FILE" >/dev/null 2>&1; then
    git -C "$SRC" apply --reverse "$PATCH_FILE"
  fi
}
apply_upstream_patch
trap revert_upstream_patch EXIT

COMMON=(
  -O3
  -DNDEBUG
  -D__LIBRETRO__
  -DHAVE_ASPRINTF
  -DHAVE_NO_LANGEXTRA
  -DFRONTEND_SUPPORTS_ARGB888
  -DFCEUX_WASM_MEMORY_ROM
  -DLOCAL_LE=1
  -DLSB_FIRST=1
  -DPATH_MAX=1024
  # Newer emsdk moved zlib out of the default sysroot; FCEUX crc32.cpp needs it.
  -sUSE_ZLIB=1
  -I"$SRC/src"
  -I"$SRC/src/input"
  -I"$SRC/src/boards"
  -I"$SRC/src/drivers/libretro"
  -I"$SRC/src/drivers/libretro/libretro-common/include"
)

CORE_CPP=(
  cart.cpp cheat.cpp utils/crc32.cpp drawing.cpp utils/endian.cpp
  utils/memory.cpp utils/xstring.cpp emufile.cpp fceu.cpp fds.cpp file.cpp
  filter.cpp utils/general.cpp input.cpp utils/md5.cpp nsf.cpp palette.cpp
  ppu.cpp sound.cpp state.cpp video.cpp vsuni.cpp ines.cpp unif.cpp x6502.cpp
  utils/unzip.cpp utils/ioapi.cpp
  drivers/libretro/libretro_input.cpp drivers/libretro/libretro.cpp
  drivers/libretro/fceux_wasm.cpp
)

object_for() {
  local file="$1"
  printf '%s/obj/%s.o' "$BUILD" "${file//\//_}"
}

for rel in "${CORE_CPP[@]}"; do
  file="$SRC/src/$rel"
  obj="$(object_for "$rel")"
  if [[ -f "$obj" && "$obj" -nt "$file" && "$obj" -nt "$PACKAGE/native/fceux_wasm.cpp" ]]; then continue; fi
  echo "CXX $rel"
  em++ "${COMMON[@]}" -std=c++11 -c "$file" -o "$obj"
done

while IFS= read -r file; do
  rel="${file#"$SRC/src/"}"
  obj="$(object_for "$rel")"
  if [[ -f "$obj" && "$obj" -nt "$file" ]]; then continue; fi
  case "$file" in
    *.cpp)
      echo "CXX $rel"
      em++ "${COMMON[@]}" -std=c++11 -c "$file" -o "$obj"
      ;;
    *.c)
      echo "CC  $rel"
      emcc "${COMMON[@]}" -std=gnu11 -c "$file" -o "$obj"
      ;;
  esac
done < <(find "$SRC/src/input" "$SRC/src/boards" -maxdepth 1 -type f \( -name '*.cpp' -o -name '*.c' \) | sort)

LIBRETRO_C=(
  compat/compat_posix_string.c compat/compat_strcasestr.c compat/compat_strl.c
  compat/fopen_utf8.c encodings/encoding_utf.c file/file_path.c file/file_path_io.c
  memmap/memalign.c streams/file_stream.c streams/file_stream_transforms.c
  streams/memory_stream.c string/stdstring.c time/rtime.c vfs/vfs_implementation.c
)
for rel in "${LIBRETRO_C[@]}"; do
  file="$SRC/src/drivers/libretro/libretro-common/$rel"
  obj="$(object_for "libretro-common_$rel")"
  if [[ -f "$obj" && "$obj" -nt "$file" ]]; then continue; fi
  echo "CC  libretro-common/$rel"
  emcc "${COMMON[@]}" -std=gnu11 -c "$file" -o "$obj"
done

EXPORTS='["_malloc","_free","_fceux_wasm_init","_fceux_wasm_load_rom","_fceux_wasm_reset","_fceux_wasm_set_buttons","_fceux_wasm_set_player_buttons","_fceux_wasm_run_frame","_fceux_wasm_framebuffer_ptr","_fceux_wasm_framebuffer_len","_fceux_wasm_framebuffer_width","_fceux_wasm_framebuffer_height","_fceux_wasm_audio_ptr","_fceux_wasm_audio_len","_fceux_wasm_audio_sample_rate","_fceux_wasm_audio_channels","_fceux_wasm_capture_state","_fceux_wasm_state_ptr","_fceux_wasm_state_len","_fceux_wasm_restore_state","_fceux_wasm_battery_ptr","_fceux_wasm_load_battery","_fceux_wasm_battery_len","_fceux_wasm_dispose","_fceux_wasm_cheat_abi_version","_fceux_wasm_cheats_apply","_fceux_wasm_cheats_clear","_fceux_wasm_read_ram","_fceux_wasm_write_ram","_fceux_wasm_max_players","_fceux_wasm_four_player_enabled","_fceux_wasm_set_four_player"]'
em++ -O3 -std=c++11 --no-entry \
  -sUSE_ZLIB=1 \
  -sSTANDALONE_WASM=1 \
  -sWASM=1 \
  -sFILESYSTEM=0 \
  -sALLOW_MEMORY_GROWTH=0 \
  -sINITIAL_MEMORY=67108864 \
  -sSTACK_SIZE=1048576 \
  -sERROR_ON_UNDEFINED_SYMBOLS=1 \
  -sEXPORTED_FUNCTIONS="$EXPORTS" \
  "$BUILD"/obj/*.o \
  -o "$OUT/fceux.wasm"

(
  cd "$OUT"
  shasum -a 256 fceux.wasm | tee fceux.sha256
)

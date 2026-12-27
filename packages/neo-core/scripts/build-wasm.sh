#!/usr/bin/env bash
set -euo pipefail

# Module responsibility: build the in-memory Neo Geo WASM from pinned FBNeo
# sources (neogeo libretro subset), applying local memory-archive and
# Emscripten build patches, then emit a verifiable artifact.
PACKAGE="$(cd "$(dirname "$0")/.." && pwd)"
SRC="${FBNEO_SOURCE_DIR:-}"
OUT="$PACKAGE/wasm"
BUILD="${FBNEO_BUILD_DIR:-$PACKAGE/temp/neo-wasm-build}"
EMSDK_DIR="${EMSDK_DIR:-/private/tmp/emsdk}"
EXPECTED_COMMIT="$(tr -d '[:space:]' < "$PACKAGE/UPSTREAM_COMMIT.txt")"

if [[ -z "$SRC" ]]; then
  echo "FBNEO_SOURCE_DIR is required." >&2
  echo "Use a full checkout at commit $EXPECTED_COMMIT." >&2
  exit 2
fi
if [[ ! -f "$SRC/src/burner/libretro/libretro.cpp" || ! -f "$SRC/src/burn/drv/neogeo/d_neogeo.cpp" ]]; then
  echo "FBNeo source not found: $SRC" >&2
  exit 2
fi
if [[ ! -f "$EMSDK_DIR/emsdk_env.sh" ]]; then
  echo "Emscripten SDK not found: $EMSDK_DIR" >&2
  exit 2
fi

if [[ -e "$SRC/.git" ]] && git -C "$SRC" rev-parse --git-dir >/dev/null 2>&1; then
  ACTUAL_COMMIT="$(git -C "$SRC" rev-parse HEAD)"
  if [[ "$ACTUAL_COMMIT" != "$EXPECTED_COMMIT" ]]; then
    echo "FBNeo source commit mismatch: expected $EXPECTED_COMMIT, got $ACTUAL_COMMIT" >&2
    exit 2
  fi
  if [[ -n "$(git -C "$SRC" status --porcelain --untracked-files=no)" ]]; then
    echo "FBNeo source has tracked local changes; use a clean checkout." >&2
    exit 2
  fi
else
  echo "Warning: source checkout has no Git metadata; cannot verify the pinned commit." >&2
fi

# shellcheck disable=SC1091
source "$EMSDK_DIR/emsdk_env.sh" >/dev/null
for tool in emcc em++ emar make perl patch; do
  command -v "$tool" >/dev/null || { echo "$tool not on PATH" >&2; exit 2; }
done

STAGE="$BUILD/src"
rm -rf "$STAGE"
mkdir -p "$STAGE" "$BUILD/lr-common" "$OUT"
tar -C "$SRC" --exclude=.git -cf - . | tar -C "$STAGE" -xf -

# Local modifications: load game/BIOS ZIP archives from WASM memory instead of
# the filesystem, and disable Musashi's setjmp/longjmp address-error trap.
patch -p1 -d "$STAGE" < "$PACKAGE/third_party/fbneo/emscripten-memory-archive.patch"

# The upstream repository ships a full driverlist.h; regenerate it for the
# neogeo subset so referenced BurnDrv* symbols match the compiled drivers.
(
  cd "$STAGE"
  perl src/dep/scripts/gamelist.pl \
    -o src/dep/generated/driverlist.h \
    -l gamelist.txt \
    src/burn/drv/neogeo/d_neogeo.cpp
)

# Neo Geo cartridge games never use MAME .lay artwork; replace the artwork
# module with a tiny no-op stub so the SVG/PNG renderer is dead-code eliminated.
cp "$PACKAGE/native/neo_artwork_stub.cpp" "$STAGE/src/burn/burn_artwork.cpp"

# Remove any archive from a previous build so objects from a different subset
# or feature set never linger inside the static archive.
rm -f "$STAGE/src/burner/libretro/libfbneo_neogeo.a"

JOBS="${JOBS:-4}"
# Link-time optimization shrinks hot interpreter loops (~16% faster under
# WeChat's non-JIT JSC) even though it slightly enlarges the artifact.
CFLAGS="-flto" CXXFLAGS="-flto" make -C "$STAGE/src/burner/libretro" -j"$JOBS" \
  platform=emscripten SUBSET=neogeo \
  CC=emcc CXX=em++ LD=em++ AR=emar \
  TARGET=libfbneo_neogeo.a \
  EXTERNAL_ZLIB=0 INCLUDE_7Z_SUPPORT=0 INCLUDE_CHD_SUPPORT=0 \
  all

# libretro-common objects normally supplied by a static-linking libretro
# frontend. FBNeo's emscripten platform target assumes STATIC_LINKING=1, so
# build the required stream/path helpers explicitly.
LR_INC=(
  -I"$STAGE/src/burner/libretro/libretro-common/include"
  -I"$STAGE/src/burner/libretro"
  -I"$STAGE/src/burn"
  -I"$STAGE/src/burner"
  -I"$STAGE/src/intf"
)
LR_SOURCES=(
  libretro-common/file/file_path.c
  libretro-common/file/file_path_io.c
  libretro-common/file/retro_dirent.c
  libretro-common/encodings/encoding_utf.c
  libretro-common/compat/compat_posix_string.c
  libretro-common/compat/compat_strcasestr.c
  libretro-common/compat/compat_strl.c
  libretro-common/compat/compat_strldup.c
  libretro-common/string/stdstring.c
  libretro-common/streams/file_stream.c
  libretro-common/streams/file_stream_transforms.c
  libretro-common/features/features_cpu.c
  libretro-common/file/config_file.c
  libretro-common/file/config_file_userdata.c
  libretro-common/lists/string_list.c
  libretro-common/memmap/memalign.c
  libretro-common/time/rtime.c
  libretro-common/vfs/vfs_implementation.c
)
for f in "${LR_SOURCES[@]}"; do
  obj="$BUILD/lr-common/$(basename "${f%.c}").o"
  if [[ -f "$obj" && "$obj" -nt "$STAGE/$f" ]]; then
    continue
  fi
  echo "CC  $f"
  emcc -c -O3 -flto -DNDEBUG -D__LIBRETRO__ -DLSB_FIRST -std=gnu99 \
    "${LR_INC[@]}" "$STAGE/src/burner/libretro/$f" -o "$obj"
done

# unzip.c still supports ZSTD-compressed ZIP entries; keep the decompressor
# even though the CHD container backend is stubbed out.
echo "CC  dep/libs/zstd/zstddeclib.c"
emcc -c -O3 -flto -DNDEBUG -D__LIBRETRO__ -DLSB_FIRST -std=gnu99 \
  -I"$STAGE/src/dep/libs/zstd" \
  "$STAGE/src/dep/libs/zstd/zstddeclib.c" -o "$BUILD/zstd.o"

echo "CXX native/neo_wasm.cpp"
em++ -O3 -flto -std=gnu++17 -D__LIBRETRO__ -DSUPPORT_SPLIT_DRIVER -DBUILD_NEOGEO -DLSB_FIRST \
  -I"$STAGE/src/burner/libretro" \
  -I"$STAGE/src/burner/libretro/libretro-common/include" \
  -I"$STAGE/src/burn" \
  -I"$STAGE/src/burner" \
  -c "$PACKAGE/native/neo_wasm.cpp" -o "$BUILD/neo_wasm.o"

# CHD CD images are unsupported in this cartridge-only build; the stub replaces
# cd_chd.cpp/libchdr so zstd/lzma/FLAC code is never linked.
echo "CXX native/neo_chd_stub.cpp"
em++ -O3 -flto -std=gnu++17 -D__LIBRETRO__ -DSUPPORT_SPLIT_DRIVER -DBUILD_NEOGEO -DLSB_FIRST \
  -I"$STAGE/src/burner/libretro" \
  -I"$STAGE/src/burner/libretro/libretro-common/include" \
  -I"$STAGE/src/burn" \
  -I"$STAGE/src/burner" \
  -I"$STAGE/src/intf" \
  -c "$PACKAGE/native/neo_chd_stub.cpp" -o "$BUILD/neo_chd_stub.o"

EXPORTS='["_malloc","_free","_neo_wasm_init","_neo_wasm_dispose","_neo_wasm_set_system","_neo_wasm_set_region","_neo_wasm_load_rom","_neo_wasm_reset","_neo_wasm_set_player_buttons","_neo_wasm_run_frame","_neo_wasm_framebuffer_ptr","_neo_wasm_framebuffer_len","_neo_wasm_framebuffer_width","_neo_wasm_framebuffer_height","_neo_wasm_framebuffer_is_raw","_neo_wasm_audio_ptr","_neo_wasm_audio_len","_neo_wasm_audio_sample_rate","_neo_wasm_audio_channels","_neo_wasm_system_type","_neo_wasm_frame_rate_milli","_neo_wasm_capture_state","_neo_wasm_state_ptr","_neo_wasm_state_len","_neo_wasm_restore_state","_neo_wasm_battery_ptr","_neo_wasm_battery_len","_neo_wasm_load_battery","_neo_wasm_error_ptr","_neo_wasm_error_len","_neo_wasm_set_raw_output","_neo_wasm_set_audio_interpolation","_neo_wasm_set_audio_sample_rate","_neo_wasm_set_frameskip","_neo_wasm_frame_video_updated","_neo_wasm_set_video_enabled","_neo_wasm_set_audio_enabled","_neo_wasm_set_color_depth32","_neo_wasm_framebuffer_format"]'

em++ -O3 -flto -std=gnu++17 --no-entry \
  -sSTANDALONE_WASM=1 \
  -sWASM=1 \
  -sFILESYSTEM=0 \
  -sALLOW_MEMORY_GROWTH=1 \
  -sINITIAL_MEMORY=33554432 \
  -sMAXIMUM_MEMORY=536870912 \
  -sSTACK_SIZE=4194304 \
  -sSUPPORT_LONGJMP=0 \
  -sERROR_ON_UNDEFINED_SYMBOLS=1 \
  -sEXPORTED_FUNCTIONS="$EXPORTS" \
  "$BUILD/neo_wasm.o" \
  "$BUILD/neo_chd_stub.o" \
  "$BUILD/zstd.o" \
  "$BUILD"/lr-common/*.o \
  "$STAGE/src/burner/libretro/libfbneo_neogeo.a" \
  -lm \
  -o "$OUT/neo.wasm"

(
  cd "$OUT"
  shasum -a 256 neo.wasm | tee neo.sha256
)

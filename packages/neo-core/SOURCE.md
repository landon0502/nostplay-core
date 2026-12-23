# Corresponding Source

This document identifies the source code for the object code distributed in
`@nostplay/neo-core` (npm scoped package).

## Exact upstream revisions

### Geolith emulator

- Upstream repository: <https://github.com/libretro/geolith-libretro>
- Commit: `b165a0dfbfcb3b048f6da3f61cbeab2cc57f9a43`
- Commit tree: <https://github.com/libretro/geolith-libretro/tree/b165a0dfbfcb3b048f6da3f61cbeab2cc57f9a43>
- Upstream archive: <https://github.com/libretro/geolith-libretro/archive/b165a0dfbfcb3b048f6da3f61cbeab2cc57f9a43.tar.gz>
- Upstream license: `LICENSE` in that commit, BSD 3-Clause (`BSD-3-Clause`);
  includes MIT/BSD-3-Clause components (Musashi, YMFM-C, Jolly Good Z80, miniz,
  Speex, zstd)

### lithogen ZIP converter

- Upstream repository: <https://github.com/carmiker/lithogen>
- Commit: `ef0f9bd94e31689def44b49e0f8351e0206b622d`
- Commit tree: <https://github.com/carmiker/lithogen/tree/ef0f9bd94e31689def44b49e0f8351e0206b622d>
- Upstream archive: <https://github.com/carmiker/lithogen/archive/ef0f9bd94e31689def44b49e0f8351e0206b622d.tar.gz>
- Upstream license: `third_party/lithogen/LICENSE` in this package, BSD 3-Clause
  (`BSD-3-Clause`); decryption algorithms, tables and ROM layout data are
  derived from MAME (BSD-3-Clause). Bundles miniz (MIT; see
  `licenses/miniz-MIT.txt`).

## Local modifications

- `native/neo_wasm.cpp`: local WebAssembly adapter compiled separately and
  linked against the Geolith static core. It directly calls the Geolith C API
  (`geo_init`, `geo_bios_load_mem`, `geo_neo_load`, `geo_reset`, `geo_exec`,
  `geo_lspc_set_buffer`, `geo_mixer_*`, `geo_state_*`, `geo_mem_ptr`) and
  provides:
  - in-memory `.neo` ROM and BIOS zip loading (no filesystem);
  - RGBA8888 framebuffer conversion from the 320x264 LSPC buffer with default
    8-pixel overscan crop (`304x224`);
  - 44.1 kHz interleaved stereo PCM via Geolith's mixer/Speex resampler;
  - two-player input mapping, MVS coin slots, AES/MVS system and region
    selection;
  - savestate capture/restore; battery blob combining NVRAM (64 KiB),
    memory card (2 KiB) and cart RAM (8 KiB).
- `native/emscripten-no-longjmp.patch`: build-time patch applied to a staged
  copy of `src/m68k/m68kcpu.h`. Under `__EMSCRIPTEN__`, Musashi's bus-error
  `setjmp`/`longjmp` trap is disabled (standalone WASM cannot use JS
  `longjmp`); the bus-error path instead halts the CPU. No upstream checkout
  is modified in place.
- `third_party/lithogen/neo_convert_wasm.c`: local wrapper compiled with the
  pinned lithogen sources. It exposes `lithogen_wasm_convert`,
  `lithogen_wasm_output_ptr/len/free`, `lithogen_wasm_status`,
  `lithogen_wasm_error` and `lithogen_wasm_set_count`; converts one ZIP held in
  WASM memory into a TerraOnion `.neo` image without filesystem access.
- `third_party/lithogen/zipio-memory.patch`: build-time patch applied to a
  staged copy of lithogen `src/zipio.c`, adding `nc_zipset_open_mem` backed by
  miniz's `mz_zip_reader_init_mem`. No upstream checkout is modified in place.
- `src/zip-converter.ts`: TypeScript wrapper exposing `NeoZipConverter`,
  `NeoZipConversionError`, `createLithogenWasmImports`,
  `instantiateLithogenWasm`, `lithogenStatusName` and `isZipArchive`, plus
  optional `NeoCore.loadRom` ZIP conversion when a converter and candidate set
  names are supplied.

The Geolith build uses Emscripten with the flags documented in
`scripts/build-wasm.sh`: `-O3 -DNDEBUG`, `HAVE_ZLIB`, `HAVE_7ZIP`,
`HAVE_DR_FLAC`, `HAVE_FLAC`, `HAVE_ZSTD`, `ZSTD_DISABLE_ASM`, `HAVE_CHDR`,
Geolith's cartridge/CD source list and bundled deps (miniz, zstd, speex),
omitting `libretro/libretro.c` and `libretro-common`. The final standalone WASM
uses `STANDALONE_WASM=1`, `FILESYSTEM=0`, `ALLOW_MEMORY_GROWTH=1`,
`INITIAL_MEMORY=67108864`, `MAXIMUM_MEMORY=1073741824`, `STACK_SIZE=4194304`,
`SUPPORT_LONGJMP=0`, and an explicit export list.

The lithogen build uses Emscripten with the flags documented in
`scripts/build-lithogen-wasm.sh`: `-O3 -DNDEBUG -ffunction-sections
-fdata-sections`, the pinned `src/` sources, crypt sources and bundled
`miniz/miniz.c` plus the local wrapper. The final standalone WASM uses
`STANDALONE_WASM=1`, `FILESYSTEM=0`, `ALLOW_MEMORY_GROWTH=1`,
`INITIAL_MEMORY=67108864`, `MAXIMUM_MEMORY=1073741824`, `STACK_SIZE=4194304`,
`SUPPORT_LONGJMP=0`, `-Wl,--gc-sections` and an explicit export list.

No ROMs or BIOS images are bundled; users must supply a `.neo` ROM (or a MAME
ZIP they are entitled to use) and the matching BIOS zip (`aes.zip` /
`neogeo.zip`).

## Packaged binaries

- Artifact: `wasm/neo.wasm`
- SHA-256: `62b3a3b3692626a5c481693cb67ba29def7ab28c3a19f094df61a3aec40c13ee`
- Size: 486,131 bytes
- Artifact: `wasm/lithogen.wasm`
- SHA-256: `4edbc568ca3c3197070c523e5b7379c294f78feb4bbcdf55569373a689406325`
- Size: 261,334 bytes

## Complete source archive for a release

A distributor must attach the corresponding source archive to the same release
page as the npm package. With full Git checkouts of both pinned upstream
commits:

```bash
GEOLITH_SOURCE_DIR=/path/to/geolith-libretro \
LITHOGEN_SOURCE_DIR=/path/to/lithogen \
pnpm --filter @nostplay/neo-core run source:archive
```

The command writes:

```text
release/nostplay-neo-core-<version>-source.tar.gz
release/nostplay-neo-core-<version>-source.tar.gz.sha256
```

The archive contains the exact Geolith tree at its pinned commit, the exact
lithogen tree at its pinned commit, the local adapters/wrapper/patches, build
scripts, license files and package metadata. Keep this archive available for
as long as the corresponding npm version is distributed.

## Rebuild

Run from `packages/neo-core` (or prefix each command with
`pnpm --filter @nostplay/neo-core` from the workspace root):

```bash
EMSDK_DIR=/path/to/emsdk \
GEOLITH_SOURCE_DIR=/path/to/geolith-libretro \
bash scripts/build-wasm.sh

EMSDK_DIR=/path/to/emsdk \
LITHOGEN_SOURCE_DIR=/path/to/lithogen \
bash scripts/build-lithogen-wasm.sh

pnpm run build
pnpm run test
pnpm run verify:package
```

Each source checkout must be at the exact commit above. The build scripts
reject a different commit and tracked local changes when the checkout exposes
Git metadata.

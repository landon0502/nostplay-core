# Corresponding Source

This document identifies the source code for the object code distributed in
`@nostplay/neo-core` (npm scoped package).

## Exact upstream revision

- Upstream repository: <https://github.com/libretro/fbneo>
- Commit: `88e7f4a5966d1f5f6e9a6ea889c406dce7b3d4ab`
- Commit tree: <https://github.com/libretro/fbneo/tree/88e7f4a5966d1f5f6e9a6ea889c406dce7b3d4ab>
- Upstream archive: <https://github.com/libretro/fbneo/archive/88e7f4a5966d1f5f6e9a6ea889c406dce7b3d4ab.tar.gz>
- Upstream license: `LICENSE` in this package (verbatim FB Neo license from
  `src/license.txt` at that commit, including MAME license terms and notices)
- Bundled component licenses: see `licenses/` and `THIRD_PARTY_NOTICES.md`

## Local modifications

- `third_party/fbneo/emscripten-memory-archive.patch`: build-time patch
  applied to a staged copy of the upstream tree:
  - `src/burner/zipfn.cpp`: adds an Emscripten memory-backed minizip file
    interface (`unzOpen2_64` with read/seek callbacks) and resolves the game
    and BIOS ZIP archives through `fbneo_wasm_archive_lookup` instead of
    opening files on disk;
  - `src/cpu/m68k/m68kcpu.h`: disables Musashi's `setjmp`/`longjmp`
    address-error trap under `__EMSCRIPTEN__` (standalone WASM has no JS
    longjmp bridge);
  - `src/dep/libs/plutosvg/plutovg-ft-raster.c`: replaces the FreeType
    rasterizer's `setjmp`/`longjmp` with a no-op stub under `__EMSCRIPTEN__`
    so LTO builds do not emit `env.setjmp`/`env.longjmp` imports for unused
    SVG artwork rendering;
  - `src/burner/libretro/deps/ugui/ugui_config.h` and
    `src/burner/libretro/ugui_tools.c`: disable the ~24 MB Source Han Sans
    bitmap font and use the built-in 8x8 font for the core error screen;
    `native/neo_artwork_stub.cpp` replaces `src/burn/burn_artwork.cpp` at
    build time because Neo Geo cartridge games use no MAME `.lay` artwork;
  - `src/burner/libretro/retro_cdemu.cpp`: includes `cd_chd.h` unconditionally
    and links `native/neo_chd_stub.cpp` with `INCLUDE_CHD_SUPPORT=0`, omitting
    the libchdr/lzma CHD backend (cartridge ROMs are ZIP sets; CD images are
    not supported by this ABI). `zstddeclib.c` is still built because
    `unzip.c` supports ZSTD-compressed ZIP entries. No upstream checkout is
    modified in place.
- `native/neo_wasm.cpp`: local WebAssembly host/adapter built into the package.
  It implements a minimal libretro frontend (environment, video refresh,
  audio batch, input state/poll callbacks) and the in-memory archive lookup
  used by the patched ZIP loader. It exposes the `neo_wasm_*` ABI for:
  - loading a Neo Geo MAME/FBNeo ROM set ZIP plus `neogeo.zip` BIOS archive
    directly from WASM memory, with an explicit MAME set name; the archives
    are referenced from the caller buffers for the duration of `load_rom`
    instead of being copied into a second WASM heap block;
  - RGBA8888 framebuffer conversion from FBNeo's XRGB8888 output using packed
    32-bit stores, plus optional raw XRGB8888 output (`neo_wasm_set_raw_output`)
    that exposes FBNeo's own frame pointer without any copy or conversion;
  - 44.1/48 kHz stereo S16 PCM audio batch capture with optional audio
    interpolation toggle (`neo_wasm_set_audio_interpolation`) and sample-rate
    selection (`neo_wasm_set_audio_sample_rate`);
  - per-frame video rendering toggle (`neo_wasm_set_video_enabled`) and
    audio-synthesis toggle (`neo_wasm_set_audio_enabled`) via the libretro
    audio/video-enable bitmask (bit 3 hard-disables FBNeo sound rendering);
  - adaptive 16/32-bit color-depth selection (`neo_wasm_set_color_depth32`)
    and framebuffer format reporting (`neo_wasm_framebuffer_format`) so hosts
    can consume raw RGB565 or raw XRGB8888 frames without a copy;
  - fixed frameskip control (`neo_wasm_set_frameskip`) and per-frame
    `neo_wasm_frame_video_updated` reporting so hosts can skip redundant
    texture uploads on frames where FBNeo skipped rendering;
  - two-player 10-button input mapping, AES/MVS and region selection via
    FBNeo's `fbneo-neogeo-mode` option;
  - snapshots via libretro `retro_serialize`/`retro_unserialize`;
  - battery save blob combining FBNeo NVRAM (64 KiB) and MemoryCard
    (128 KiB) via `BurnAreaScan`.
- `src/index.ts`: TypeScript API wrapper (`NeoCore`, `NeoWasmExports`,
  `createNeoWasmImports`, `instantiateNeoWasm`). The host injects the
  `WebAssembly.instantiate`/`WXWebAssembly.instantiate` factory; the runtime
  does not import DOM, Node, Cocos, or `wx` APIs.

The build script `scripts/build-wasm.sh`:
1. stages the pinned FBNeo tree and applies the local patch;
2. regenerates `src/dep/generated/driverlist.h` for the `neogeo` subset with
   the upstream `gamelist.pl` script;
3. builds the `SUBSET=neogeo` libretro core static archive with
   `platform=emscripten`, `EXTERNAL_ZLIB=0`, `INCLUDE_7Z_SUPPORT=0`,
   `INCLUDE_CHD_SUPPORT=0` and `-flto` (`emcc`/`em++`/`emar`);
4. compiles the required `libretro-common` stream/path/VFS helper objects
   that are normally supplied by a static-linking libretro frontend, also
   with `-flto`;
5. compiles `native/neo_wasm.cpp` and the `native/neo_artwork_stub.cpp` /
   `native/neo_chd_stub.cpp` replacements with `-flto`, then links the
   standalone WASM with `STANDALONE_WASM=1`, `FILESYSTEM=0`,
   `ALLOW_MEMORY_GROWTH=1`, `INITIAL_MEMORY=33554432`,
   `MAXIMUM_MEMORY=536870912`, `STACK_SIZE=4194304`, `SUPPORT_LONGJMP=0`, and an
   explicit export list.

## Packaged binary

- Artifact: `wasm/neo.wasm`
- SHA-256: `732f5fadaaac52de8bb601337cdbfd3b0970c06210cc3b8473267325a4f4100a`
- Size: 3,571,688 bytes

## Complete source archive for a release

A distributor must attach the corresponding source archive to the same release
page as the npm package. With a full Git checkout of the pinned upstream commit:

```bash
FBNEO_SOURCE_DIR=/path/to/fbneo \
pnpm --filter @nostplay/neo-core run source:archive
```

The command writes:

```text
release/nostplay-neo-core-<version>-source.tar.gz
release/nostplay-neo-core-<version>-source.tar.gz.sha256
```

The archive contains the exact upstream FBNeo tree at the pinned commit, the
local adapter, patch, build scripts, license files, package metadata and
corresponding source manifest. Keep this archive available for as long as the
corresponding npm version is distributed. The FB Neo license requires changes
to the source code to be made public.

## Rebuild

Run from `packages/neo-core` (or prefix each command with
`pnpm --filter @nostplay/neo-core` from the workspace root):

```bash
EMSDK_DIR=/path/to/emsdk \
FBNEO_SOURCE_DIR=/path/to/fbneo \
bash scripts/build-wasm.sh

pnpm run build
pnpm run test
pnpm run verify:package
```

The source checkout must be at the exact commit above and clean. The build
script rejects a different commit when the checkout exposes Git metadata.
Requires Emscripten SDK (`emcc`, `em++`, `emar`), `make`, `perl`, and `patch`.
Optional real-ROM integration tests use `FBNEO_TEST_ROM_ZIP`,
`FBNEO_TEST_BIOS_ZIP`, and `FBNEO_TEST_SET_NAME` (default `twinspri`).

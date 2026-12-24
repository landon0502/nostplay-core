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
    longjmp bridge). No upstream checkout is modified in place.
- `native/neo_wasm.cpp`: local WebAssembly host/adapter built into the package.
  It implements a minimal libretro frontend (environment, video refresh,
  audio batch, input state/poll callbacks) and the in-memory archive lookup
  used by the patched ZIP loader. It exposes the `neo_wasm_*` ABI for:
  - loading a Neo Geo MAME/FBNeo ROM set ZIP plus `neogeo.zip` BIOS archive
    directly from WASM memory, with an explicit MAME set name;
  - 304x224 RGBA8888 framebuffer conversion from FBNeo's XRGB8888 output;
  - 44.1 kHz stereo S16 PCM audio batch capture;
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
   `INCLUDE_CHD_SUPPORT=1` (`emcc`/`em++`/`emar`);
4. compiles the required `libretro-common` stream/path/VFS helper objects
   that are normally supplied by a static-linking libretro frontend;
5. compiles `native/neo_wasm.cpp` and links the standalone WASM with
   `STANDALONE_WASM=1`, `FILESYSTEM=0`, `ALLOW_MEMORY_GROWTH=1`,
   `INITIAL_MEMORY=67108864`, `MAXIMUM_MEMORY=1073741824`, `STACK_SIZE=4194304`,
   `SUPPORT_LONGJMP=0`, and an explicit export list.

## Packaged binary

- Artifact: `wasm/neo.wasm`
- SHA-256: `d0c86af8899ee025a806faa86a9a9462625a549ff54d70b1d7754752400262bb`
- Size: 7,371,089 bytes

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

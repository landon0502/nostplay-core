# Corresponding Source

This document identifies the source code for the object code distributed in
`@nostplay/sfc-core` (npm scoped package).

## Exact upstream revision

- Upstream repository: <https://github.com/libretro/snes9x>
- Commit: `af870e0e46e02c64818d02db221040cc06d4aafc`
- Commit tree: <https://github.com/libretro/snes9x/tree/af870e0e46e02c64818d02db221040cc06d4aafc>
- Upstream archive: <https://github.com/libretro/snes9x/archive/af870e0e46e02c64818d02db221040cc06d4aafc.tar.gz>
- Upstream license: `LICENSE` in that commit, the Snes9x license
  (non-commercial and personal use only; see `LICENSE` and `NOTICE.md`)
- Bundled components: `snes_ntsc` (`LGPL-2.1`), `libretro-common` (MIT)

## Local modifications

The local WebAssembly adapter is `native/snes_wasm.cpp`. It is compiled
separately and linked against the upstream Snes9x core sources (including
`libretro/libretro.cpp` and the bundled `libretro-common` sources); no upstream
source file is modified. The adapter provides:

- a minimal libretro frontend: RGB565 video conversion to RGBA8888 using
  precomputed component lookup tables (an optional WASM SIMD128 path is kept
  behind `__wasm_simd128__` but is not enabled in the compatible release
  build), pre-reserved audio batch collection, two-player input mapping, and a
  no-op log callback;
- `snes_wasm_init` / `snes_wasm_dispose`: lifecycle;
- `snes_wasm_load_rom`: in-memory `.sfc` / `.smc` loading through
  `retro_load_game` (no filesystem or external BIOS required);
- `snes_wasm_run_frame`: single-frame stepping via `retro_run`;
- dynamic RGBA8888 framebuffer dimensions (`256x224` default, up to hi-res
  modes) and interleaved S16 stereo PCM at the DSP sample rate (32040 Hz);
- region and frame-rate queries for NTSC/PAL scheduling;
- save-state capture/restore through `retro_serialize` / `retro_unserialize`;
- SRAM battery save capture/restore through `RETRO_MEMORY_SAVE_RAM`;
- S-RTC / SPC7110 RTC capture/restore through `RETRO_MEMORY_RTC`;
- cheat ABI v1 (`snes_wasm_cheat_abi_version`, `snes_wasm_cheats_apply`,
  `snes_wasm_cheats_clear`) using `S9xCheatValidate` for atomic validation and
  `S9xAddCheatGroup` / `S9xEnableCheatGroup` for the native list.

The build uses Emscripten with the flags documented in
`scripts/build-wasm.sh`: `-O3 -DNDEBUG -flto`,
`-ffunction-sections -fdata-sections`, `__LIBRETRO__`,
`ALLOW_CPU_OVERCLOCK`, `SKIP_STDIO_REDEFINES`, `RETRO_ATOMIC_FORCE_VOLATILE`
(single-threaded build), `-fno-strict-aliasing -fno-exceptions -fno-rtti`,
and the upstream Snes9x C/C++ source list plus `libretro-common`. The final
standalone WASM is linked with `-flto -Wl,--gc-sections` and uses
`STANDALONE_WASM=1`, `FILESYSTEM=0`, `ALLOW_MEMORY_GROWTH=0`,
`INITIAL_MEMORY=67108864`, `STACK_SIZE=1048576`, `SUPPORT_LONGJMP=0`, and an
explicit export list. The release build intentionally omits `-msimd128` so
WeChat device WebAssembly runtimes without SIMD128 support can still
instantiate the module. No ROMs or BIOS files are part of the source or binary
distribution.

## Packaged binary

- Artifact: `wasm/snes.wasm`
- SHA-256: `974c4ce00a4249b77a111767f09c485fa1600d91a35f9715bc82ae6983d3b23a`
- Size: 2,955,288 bytes

## Complete source archive for a release

A distributor must attach the corresponding source archive to the same release
page as the npm package. With a full Git checkout of the pinned upstream commit:

```bash
SNES_SOURCE_DIR=/path/to/snes9x pnpm --filter @nostplay/sfc-core run source:archive
```

The command writes:

```text
release/nostplay-sfc-core-<version>-source.tar.gz
release/nostplay-sfc-core-<version>-source.tar.gz.sha256
```

The archive contains the exact upstream tree at the pinned commit, the local
adapter, build scripts, license files and package metadata. Keep this archive
available for as long as the corresponding npm version is distributed.

## Rebuild

Run from `packages/sfc-core` (or prefix each command with
`pnpm --filter @nostplay/sfc-core` from the workspace root):

```bash
EMSDK_DIR=/path/to/emsdk \
SNES_SOURCE_DIR=/path/to/snes9x \
bash scripts/build-wasm.sh

pnpm run build
pnpm run test
pnpm run verify:package
```

The source checkout must be at the exact commit above. The build script rejects
a different commit when the checkout exposes Git metadata.

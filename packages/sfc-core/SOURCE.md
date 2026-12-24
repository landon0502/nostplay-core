# Corresponding Source

This document identifies the source code for the object code distributed in
`@nostplay/sfc-core` (npm scoped package).

## Exact upstream revision

- Upstream repository: <https://github.com/libretro/snes9x2002>
- Commit: `42779d0fae5da7cb66a5fef21f504a079078d91a`
- Commit tree: <https://github.com/libretro/snes9x2002/tree/42779d0fae5da7cb66a5fef21f504a079078d91a>
- Upstream archive: <https://github.com/libretro/snes9x2002/archive/42779d0fae5da7cb66a5fef21f504a079078d91a.tar.gz>
- Upstream project: PocketSNES / Snes9x 2002, a port of Snes9x 1.39 for
  libretro (previously called PocketSNES), heavily optimized for low-power
  devices.
- Upstream license: the Snes9x license in the source headers (non-commercial
  and personal use only; see `LICENSE` and `NOTICE.md`)
- Bundled components: `libretro-common` (MIT)

## Local modifications

The local WebAssembly adapter is `native/snes_wasm.cpp`. It is compiled
separately and linked against the upstream snes9x2002 core sources (including
`libretro/libretro.c` and `libretro/libretro-common/streams/memory_stream.c`);
the build stages a clean tree at the pinned revision and applies
`third_party/snes9x2002/pocket-snes-wasm.patch` before compiling. The patch
provides:

- larger ROM buffer (`MAX_ROM_SIZE` 6 MiB -> 12 MiB) so 7/8 MiB ROMs such as
  Tales of Phantasia, Star Ocean and Fire Emblem 4 load without truncation;
- standard SNES PAL region detection (region codes 2..12 and 18) instead of
  treating every byte >= 2 as PAL, which misdetected some Korean-patched
  dumps with non-standard region bytes;
- ExHiROM (8 MiB HiROM) support: chooses the valid header half, optionally
  swaps the 4 MiB halves, maps the upper half to banks `00-7F` and the lower
  half to banks `80-FF`, and skips the Tales mapping for ExHiROM titles.

The adapter provides:

- a minimal libretro frontend: RGB565 video conversion to RGBA8888 using
  precomputed component lookup tables (an optional WASM SIMD128 path is kept
  behind `__wasm_simd128__` but is not enabled in the compatible release
  build), pre-reserved audio batch collection, two-player input mapping, and a
  no-op log callback;
- `snes_wasm_init` / `snes_wasm_dispose`: lifecycle;
- `snes_wasm_load_rom`: in-memory `.sfc` / `.smc` loading through
  `retro_load_game` (no filesystem or external BIOS required);
- `snes_wasm_run_frame`: single-frame stepping via `retro_run`;
- dynamic RGBA8888 framebuffer dimensions (`256x224` default, `256x239` with
  overscan) and interleaved S16 stereo PCM at 32040 Hz;
- region and frame-rate queries for NTSC/PAL scheduling (snes9x2002 timing:
  NTSC ~59.9227 fps, PAL ~50.3197 fps);
- save-state capture/restore through `retro_serialize` / `retro_unserialize`;
- SRAM battery save capture/restore through `RETRO_MEMORY_SAVE_RAM`;
- RTC save queries return `null` because the snes9x2002 libretro glue does not
  expose `RETRO_MEMORY_RTC` (S-RTC state is still carried inside snapshots);
- cheat ABI v1 (`snes_wasm_cheat_abi_version`, `snes_wasm_cheats_apply`,
  `snes_wasm_cheats_clear`) validating Pro Action Replay / Game Genie codes
  with `S9xProActionReplayToRaw` / `S9xGameGenieToRaw` before touching the
  native list, then using `S9xAddCheat` / `S9xEnableCheat` /
  `S9xDisableCheat` / `S9xDeleteCheats` / `S9xApplyCheats` (native limit
  75 codes).

The build uses Emscripten with the flags documented in
`scripts/build-wasm.sh`: `-O3 -DNDEBUG -flto`,
`-ffunction-sections -fdata-sections`, `HAVE_STRINGS_H`, `HAVE_STDINT_H`,
`HAVE_INTTYPES_H`, `__LIBRETRO__`, `USE_SA1`, `__OLD_RASTER_FX__`, `LAGFIX`,
`-fomit-frame-pointer -fno-strict-aliasing`, and the upstream snes9x2002 C
source list plus `libretro-common/streams/memory_stream.c`. The adapter is
compiled with `-fno-exceptions -fno-rtti`. The final standalone WASM is linked
with `-flto -Wl,--gc-sections` and uses `STANDALONE_WASM=1`, `FILESYSTEM=0`,
`ALLOW_MEMORY_GROWTH=0`, `INITIAL_MEMORY=67108864`, `STACK_SIZE=1048576`,
`SUPPORT_LONGJMP=0`, and an explicit export list. The release build
intentionally omits `-msimd128` so WeChat device WebAssembly runtimes without
SIMD128 support can still instantiate the module. No ROMs or BIOS files are
part of the source or binary distribution.

## Packaged binary

- Artifact: `wasm/snes.wasm`
- SHA-256: `a798ab82e754fd673eeaa45ff48dc6edc0b47b662127399ea2dd84f20b5358d8`
- Size: 675260 bytes

## Complete source archive for a release

A distributor must attach the corresponding source archive to the same release
page as the npm package. With a full Git checkout of the pinned upstream commit:

```bash
SNES9X2002_SOURCE_DIR=/path/to/snes9x2002 pnpm --filter @nostplay/sfc-core run source:archive
```

The command writes:

```text
release/nostplay-sfc-core-<version>-source.tar.gz
release/nostplay-sfc-core-<version>-source.tar.gz.sha256
```

The archive contains the exact upstream tree at the pinned commit, the local
adapter, local patch, build scripts, license files and package metadata. Keep
this archive available for as long as the corresponding npm version is
distributed.

## Rebuild

Run from `packages/sfc-core` (or prefix each command with
`pnpm --filter @nostplay/sfc-core` from the workspace root):

```bash
EMSDK_DIR=/path/to/emsdk \
SNES9X2002_SOURCE_DIR=/path/to/snes9x2002 \
bash scripts/build-wasm.sh

pnpm run build
pnpm run test
pnpm run verify:package
```

The source checkout must be at the exact commit above. The build script rejects
a different commit when the checkout exposes Git metadata. The legacy
`SNES_SOURCE_DIR` environment variable is still accepted as a fallback.

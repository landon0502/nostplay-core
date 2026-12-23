# Corresponding Source

This document identifies the source code for the object code distributed in
`@nostplay/ngp-core` (npm scoped package).

## Exact upstream revision

- Upstream repository: <https://github.com/libretro/beetle-ngp-libretro>
- Commit: `a50d5ac288a81f2104ddf43195a4efdd15c72227`
- Commit tree: <https://github.com/libretro/beetle-ngp-libretro/tree/a50d5ac288a81f2104ddf43195a4efdd15c72227>
- Upstream archive: <https://github.com/libretro/beetle-ngp-libretro/archive/a50d5ac288a81f2104ddf43195a4efdd15c72227.tar.gz>
- Upstream license: `COPYING` in that commit, GNU GPL version 2 or later
  (`GPL-2.0-or-later`); includes LGPL-2.1-or-later Blip_Buffer/T6W28 audio code
  and MIT-licensed `libretro-common`

## Local modifications

The local WebAssembly adapter is `native/ngp_wasm.cpp`. It is compiled
separately, linked with the upstream core sources (with `mednafen/ngp/system.c`
excluded and its platform I/O functions supplied by the adapter); no upstream
source file is modified. The adapter provides:

- minimal libretro frontend callbacks: environment, RGB565 video conversion to
  RGBA8888, audio batch collection, input polling/state mapped from the
  project button mask;
- in-memory Flash save I/O (`system_io_flash_read/write`) and
  `FLASH_StateAction` replacing `mednafen/ngp/system.c`;
- `ngp_wasm_init` / `ngp_wasm_dispose`: lifecycle;
- `ngp_wasm_load_rom`: in-memory `.ngp`/`.ngc` ROM loading through
  `retro_load_game`, NGP/NGPC detection from header `mode` byte;
- `ngp_wasm_run_frame`: single-frame stepping via `retro_run`;
- RGBA8888 framebuffer (`160x152`), interleaved S16 stereo PCM at 44100 Hz;
- `ngp_wasm_capture_state` / `ngp_wasm_restore_state` using
  `retro_serialize`/`retro_unserialize`;
- `ngp_wasm_capture_battery` / `ngp_wasm_battery_ptr` /
  `ngp_wasm_battery_len` / `ngp_wasm_load_battery` using
  `make_flash_commit` / `do_flash_read`;
- `ngp_wasm_system_type` reporting NGP vs NGPC.

The build uses Emscripten with the flags documented in
`scripts/build-wasm.sh`: `-O3 -DNDEBUG`, `NEED_BPP=16`, `NEED_BLIP=1`,
`FRONTEND_SUPPORTS_RGB565`, `LOAD_FROM_MEMORY`, `WANT_16BPP`, and the
upstream source list minus `mednafen/ngp/system.c`. The final standalone WASM
uses `STANDALONE_WASM=1`, `FILESYSTEM=0`, `ALLOW_MEMORY_GROWTH=0`,
`INITIAL_MEMORY=33554432`, `STACK_SIZE=1048576`, and an explicit export list.
No ROMs, BIOS images or game data are part of the source or binary
distribution; Mednafen NGP's reverse-engineered HLE BIOS is compiled in.

## Packaged binary

- Artifact: `wasm/ngp.wasm`
- SHA-256: `2d0cd3608a3720a11382d038de1d10100ce0d8e1082897b229ff550107bd53cf`
- Size: 241,319 bytes

## Complete source archive for a release

A distributor must attach the corresponding source archive to the same release
page as the npm package. With a full Git checkout of the pinned upstream commit:

```bash
NGP_SOURCE_DIR=/path/to/beetle-ngp-libretro pnpm --filter @nostplay/ngp-core run source:archive
```

The command writes:

```text
release/nostplay-ngp-core-<version>-source.tar.gz
release/nostplay-ngp-core-<version>-source.tar.gz.sha256
```

The archive contains the exact upstream tree at the pinned commit, the local
adapter, build scripts, license files and package metadata. Keep this archive
available for as long as the corresponding npm version is distributed.

## Rebuild

Run from `packages/ngp-core` (or prefix each command with
`pnpm --filter @nostplay/ngp-core` from the workspace root):

```bash
EMSDK_DIR=/path/to/emsdk \
NGP_SOURCE_DIR=/path/to/beetle-ngp-libretro \
bash scripts/build-wasm.sh

pnpm run build
pnpm run test
pnpm run verify:package
```

The source checkout must be at the exact commit above. The build script rejects a
different commit when the checkout exposes Git metadata.

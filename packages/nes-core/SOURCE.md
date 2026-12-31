# Corresponding Source

This document identifies the source code for the object code distributed in
`@nostplay/nes-core` (npm scoped package).

## Exact upstream revision

- Upstream repository: <https://github.com/negativeExponent/libretro-fceux>
- Commit: `358c0f9f9f1e3bb55dd8e044c317350bf970093c`
- FCEUX version: 2.7.0
- Commit tree: <https://github.com/negativeExponent/libretro-fceux/tree/358c0f9f9f1e3bb55dd8e044c317350bf970093c>
- Upstream archive: <https://github.com/negativeExponent/libretro-fceux/archive/358c0f9f9f1e3bb55dd8e044c317350bf970093c.tar.gz>
- Upstream license: `COPYING` in that commit, using `GPL-2.0-or-later`

## Local modifications

The local WebAssembly adapter is `native/fceux_wasm.cpp`. The build copies it
to `src/drivers/libretro/fceux_wasm.cpp` in the fixed upstream tree. It provides:

- an in-memory ROM entry point instead of filesystem-backed ROM loading; the
  upstream `src/file.cpp` is patched by `native/fceux_wasm_memory_rom.patch` so
  `FCEU_fopen("memory.nes")` reads the buffer registered by the adapter
  (`fceux_wasm_rom_data`, `fceux_wasm_rom_size`); `scripts/build-wasm.sh` applies
  the patch for each build and reverts it afterwards;
- a synchronous frame ABI with RGBA8888 framebuffer output;
- independent player 1-player 4 joypad masks; ports 2/3 are enabled when FCEUX
  detects Four Score / Famicom 4-player ROMs by CRC32 or the host forces Four
  Score (`fceux_wasm_max_players`, `fceux_wasm_four_player_enabled`,
  `fceux_wasm_set_four_player`);
- PCM, save-state, and battery-RAM accessors;
- a cheat ABI (`fceux_wasm_cheat_abi_version`, `fceux_wasm_cheats_apply`,
  `fceux_wasm_cheats_clear`, `fceux_wasm_read_ram`, `fceux_wasm_write_ram`) that
  atomically replaces FCEUX native read-replacement and periodic RAM-write
  cheats, clears them on ROM load/dispose, and reads/writes the 2KB internal RAM;
- a no-op Libretro frontend environment limited to the packaged runtime.

The build uses Emscripten with the flags documented in
`scripts/build-wasm.sh` and compiles FCEUX's bundled `utils/unzip.cpp` and
`utils/ioapi.cpp` against the Emscripten zlib port (`-sUSE_ZLIB=1`). No ROMs or
game data are part of the source or binary distribution.

## Packaged binary

- Artifact: `wasm/fceux.wasm`
- SHA-256: `325ec155194f4a53a64354b3e2fd571a1a20a19c2baa779bc2ec26617074af24`

## Complete source archive for a release

A distributor must attach the corresponding source archive to the same release
page as the npm package. With a full Git checkout of the pinned upstream commit:

```bash
FCEUX_SOURCE_DIR=/path/to/libretro-fceux pnpm --filter @nostplay/nes-core run source:archive
```

The command writes:

```text
release/nostplay-nes-core-<version>-source.tar.gz
release/nostplay-nes-core-<version>-source.tar.gz.sha256
```

The archive contains the exact upstream tree at the pinned commit, the local
adapter inserted at its build path, and the local build and license files. Keep
this archive available for as long as the corresponding npm version is
distributed.

## Rebuild

Run from `packages/nes-core` (or prefix each command with
`pnpm --filter @nostplay/nes-core` from the workspace root):

```bash
EMSDK_DIR=/path/to/emsdk \
FCEUX_SOURCE_DIR=/path/to/libretro-fceux \
bash scripts/build-wasm.sh

pnpm run build
pnpm run test
pnpm run verify:package
```

The source checkout must be at the exact commit above. The build script rejects a
different commit when the checkout exposes Git metadata.

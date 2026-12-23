# Corresponding Source

This document identifies the source code for the object code distributed in
`@nostplay/mgba-core` (npm scoped package).

## Exact upstream revision

- Upstream repository: <https://github.com/mgba-emu/mgba>
- Tag: `0.10.5`
- Commit: `26b7884bc25a5933960f3cdcd98bac1ae14d42e2`
- Commit tree: <https://github.com/mgba-emu/mgba/tree/26b7884bc25a5933960f3cdcd98bac1ae14d42e2>
- Upstream archive: <https://github.com/mgba-emu/mgba/archive/26b7884bc25a5933960f3cdcd98bac1ae14d42e2.tar.gz>
- Upstream license: `LICENSE` in that commit, using `MPL-2.0`
- Bundled components: `blip_buf` (`LGPL-2.1-or-later`) and `inih` (`BSD-3-Clause`)

## Local modifications

The local WebAssembly adapter is `native/mgba_wasm.cpp`. It is compiled
separately and linked against the static `libmgba` library built from the
pinned upstream tree; no upstream source file is modified. The adapter
provides:

- `mgba_wasm_init` / `mgba_wasm_dispose`: lifecycle and no-op logging logger;
- `mgba_wasm_load_rom`: in-memory ROM loading via `mCoreFindVF` and
  `core->loadROM` with `VFileFromMemory`, GBA/GB/GBC auto-detection and HLE
  BIOS fallback;
- `mgba_wasm_load_bios`: optional external BIOS injection (`mCoreLoadBIOS`);
- `mgba_wasm_run_frame`: deterministic one-frame stepping via `core->runFrame`;
- `mgba_wasm_set_player_buttons`: project button bitmask to mGBA key bits;
- RGBA8888 framebuffer output (`mgba_wasm_framebuffer_*`), converted from
  mGBA `color_t` rows;
- S16 interleaved stereo PCM output at 32768 Hz (`mgba_wasm_audio_*`), pulled
  from GBA blip channels or collected from the GB `mAVStream` callback;
- save-state capture/restore using `mCoreSaveStateNamed` /
  `mCoreLoadStateNamed` with `SAVESTATE_SAVEDATA | SAVESTATE_RTC`;
- battery save capture/restore using `savedataClone` / `savedataRestore`;
- cheat ABI v1 (`mgba_wasm_cheat_abi_version`, `mgba_wasm_cheats_apply`,
  `mgba_wasm_cheats_clear`) using mGBA `mCheatDevice` and temporary
  `mCheatSet` instances for atomic replacement.

The build uses Emscripten with the flags documented in
`scripts/build-wasm.sh`: `LIBMGBA_ONLY=ON`, static library, `M_CORE_GBA=ON`,
`M_CORE_GB=ON`, `MINIMAL_CORE=2`, `DISABLE_DEPS=ON`, `DISABLE_THREADING`,
`MGBA_STANDALONE`, `_GNU_SOURCE`, `-O3`. The final standalone WASM uses
`STANDALONE_WASM=1`, `FILESYSTEM=0`, `ALLOW_MEMORY_GROWTH=0`,
`INITIAL_MEMORY=67108864`, `STACK_SIZE=1048576`, and an explicit export list.
No ROMs, BIOS files or game data are part of the source or binary distribution.

## Packaged binary

- Artifact: `wasm/mgba.wasm`
- SHA-256: `913c606c4909c98ba77574b081400b0aa106bb370bf1e7e85287bc9c9606a656`
- Size: 794,324 bytes

## Complete source archive for a release

A distributor must attach the corresponding source archive to the same release
page as the npm package. With a full Git checkout of the pinned upstream commit:

```bash
MGBA_SOURCE_DIR=/path/to/mgba pnpm --filter @nostplay/mgba-core run source:archive
```

The command writes:

```text
release/nostplay-mgba-core-<version>-source.tar.gz
release/nostplay-mgba-core-<version>-source.tar.gz.sha256
```

The archive contains the exact upstream tree at the pinned commit, the local
adapter, build scripts, license files and package metadata. Keep this archive
available for as long as the corresponding npm version is distributed.

## Rebuild

Run from `packages/mgba-core` (or prefix each command with
`pnpm --filter @nostplay/mgba-core` from the workspace root):

```bash
EMSDK_DIR=/path/to/emsdk \
MGBA_SOURCE_DIR=/path/to/mgba \
bash scripts/build-wasm.sh

pnpm run build
pnpm run test
pnpm run verify:package
```

The source checkout must be at the exact commit above. The build script rejects a
different commit when the checkout exposes Git metadata.

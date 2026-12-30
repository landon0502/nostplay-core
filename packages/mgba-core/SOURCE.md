# Corresponding Source

This document identifies the source code for the object code distributed in
`@nostplay/mgba-core` (npm scoped package).

## Exact upstream revision

- Upstream repository: <https://github.com/mgba-emu/mgba>
- Branch: `0.11` (development version `0.11.1`)
- Commit: `bf6f8760e3e138a855a760e8bfdc6edf4bc21b1b`
- Commit tree: <https://github.com/mgba-emu/mgba/tree/bf6f8760e3e138a855a760e8bfdc6edf4bc21b1b>
- Upstream archive: <https://github.com/mgba-emu/mgba/archive/bf6f8760e3e138a855a760e8bfdc6edf4bc21b1b.tar.gz>
- Upstream license: `LICENSE` in that commit, using `MPL-2.0`
- Bundled components: `blip_buf` (`LGPL-2.1-or-later`) and `inih` (`BSD-3-Clause`)

## Local modifications

The local WebAssembly adapter is `native/mgba_wasm.cpp`. It is compiled
separately and linked against the static `libmgba` library built from the
pinned upstream tree. Before compilation, `scripts/apply-artifact-optimizations.mjs`
applies the local ARM dispatch performance patch (`native/arm-dispatch/`),
which replaces the indirect ARM/Thumb instruction function-pointer table calls
in `src/arm/arm.c` with direct switch dispatch to the statically generated
instruction handlers. The adapter provides:

- `mgba_wasm_init` / `mgba_wasm_dispose`: lifecycle and no-op logging logger;
- `mgba_wasm_load_rom`: in-memory ROM loading via `mCoreFindVF` and
  `core->loadROM` with `VFileFromMemory`, GBA/GB/GBC auto-detection and HLE
  BIOS fallback;
- `mgba_wasm_load_bios`: optional external BIOS injection (`mCoreLoadBIOS`);
- `mgba_wasm_run_frame`: deterministic one-frame stepping via `core->runFrame`;
- `mgba_wasm_set_player_buttons`: project button bitmask to mGBA key bits;
- RGB565 framebuffer output (`mgba_wasm_framebuffer_*`) written directly by
  mGBA's software renderer (`COLOR_16_BIT` + `COLOR_5_6_5`) into the exported
  buffer for zero-copy texture upload;
- four build variants: GBA-only and GB/GBC-only cores, each with scalar and
  `-msimd128` SIMD128 builds;
- combined single-call frame stepping (`mgba_wasm_step`, `mgba_wasm_meta_ptr`) to
  reduce JS/WASM boundary crossings; legacy per-field exports remain available;
- native video/audio capture toggles (`mgba_wasm_set_video_enabled`,
  `mgba_wasm_set_audio_enabled`, `mgba_wasm_video_updated`,
  `mgba_wasm_audio_buffer`) and immediate frame refresh after loadState;
- S16 interleaved stereo PCM output (`mgba_wasm_audio_*`) drained each frame from
  mGBA `mAudioBuffer` (GBA 32768 Hz; GB/GBC 131072 Hz);
- save-state capture/restore using `mCoreSaveStateNamed` /
  `mCoreLoadStateNamed` with `SAVESTATE_SAVEDATA | SAVESTATE_RTC`;
- battery save capture/restore using `savedataClone` / `savedataRestore`;
- cheat ABI v1 (`mgba_wasm_cheat_abi_version`, `mgba_wasm_cheats_apply`,
  `mgba_wasm_cheats_clear`) using mGBA `mCheatDevice` and temporary
  `mCheatSet` instances for atomic replacement.

The release builds compile the pinned sources with Emscripten/WASM clang
flags (`LIBMGBA_ONLY=ON`, static library, `M_CORE_GBA=ON`, `M_CORE_GB=ON`,
`MINIMAL_CORE=2`, `COLOR_16_BIT`, `COLOR_5_6_5`, `DISABLE_DEPS=ON`,
`DISABLE_THREADING`, `MGBA_STANDALONE`, `_GNU_SOURCE`, `-O3`, `-fno-math-errno`,
`-msign-ext -mmutable-globals -mbulk-memory -mnontrapping-fptoint`,
`-ffunction-sections -fdata-sections`), producing both the scalar core and a
`-msimd128` SIMD variant. Both artifacts are linked with `--gc-sections --strip-all`,
`INITIAL_MEMORY=67108864`, `STACK_SIZE=1048576` and an explicit export list,
then optimized and canonicalized with Binaryen `-O3` so WeChat device WASM
runtimes do not hit padded-LEB parsing errors. The ARM direct-dispatch patch is
included in `native/arm-dispatch/` and applied by
`scripts/apply-artifact-optimizations.mjs`; both are part of the corresponding
source archive. No ROMs, BIOS files or game data are part of the source or
binary distribution.

## Packaged binary

- Artifact: `wasm/mgba.wasm` (GBA scalar)
  - SHA-256: `c925f6af4f97119e8bbd6d6175ab2aafd4b57a0fec2ca1a36c95ea7da313f532`
  - Size: 638,384 bytes (Brotli q11: 143,096 bytes)
- Artifact: `wasm/mgba-simd.wasm` (GBA WebAssembly SIMD128 variant)
  - SHA-256: `17d82200ca408c17dcebf0013ac9fdc1651b7e2fba0471d5f596998b2b4af291`
  - Size: 648,038 bytes (Brotli q11: 144,971 bytes)
- Artifact: `wasm/mgba-gb.wasm` (GB/GBC scalar)
  - SHA-256: `62eae30ee6651b566f6a22ea23156636e08629fadc731d5b1e96c85e0486b838`
  - Size: 284,588 bytes (Brotli q11: 104,511 bytes)
- Artifact: `wasm/mgba-gb-simd.wasm` (GB/GBC WebAssembly SIMD128 variant)
  - SHA-256: `7d60fc944d9e8054ade28c6e04664d67f1ee01bf849bc274948b3e1e64eed42b`
  - Size: 287,479 bytes (Brotli q11: 105,035 bytes)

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

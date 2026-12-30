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
`ALLOW_MEMORY_GROWTH=1`, `INITIAL_MEMORY=67108864`, `MAXIMUM_MEMORY=134217728` (overridable via `MGBA_WASM_INITIAL_MEMORY_MB` / `MGBA_WASM_MAXIMUM_MEMORY_MB`), `STACK_SIZE=1048576` and an explicit export list,
then optimized and canonicalized with Binaryen `-O3` so WeChat device WASM
runtimes do not hit padded-LEB parsing errors. The ARM direct-dispatch patch is
included in `native/arm-dispatch/` and applied by
`scripts/apply-artifact-optimizations.mjs`; both are part of the corresponding
source archive. No ROMs, BIOS files or game data are part of the source or
binary distribution.

## Packaged binary

- Artifact: `wasm/mgba.wasm` (GBA scalar)
  - SHA-256: `13933dd49968095bb18609f5e2a4bb484543006a8a11a48527046fe742100baa`
  - Size: 638384 bytes (Brotli q11: 143,096 bytes)
- Artifact: `wasm/mgba-simd.wasm` (GBA WebAssembly SIMD128 variant)
  - SHA-256: `48c568d0ff7666986026b7ce5c9fcf4d9b63a49a450050da97b0682b0945f953`
  - Size: 648038 bytes (Brotli q11: 144,971 bytes)
- Artifact: `wasm/mgba-gb.wasm` (GB/GBC scalar)
  - SHA-256: `5d512d1cac7e27a1a0fc2e4f96da389278aa4c8e2adf16cda3519fe8ac25db98`
  - Size: 284588 bytes (Brotli q11: 104,511 bytes)
- Artifact: `wasm/mgba-gb-simd.wasm` (GB/GBC WebAssembly SIMD128 variant)
  - SHA-256: `593385a487c2e4a9d5e43ef00f2d6a50a47f2b58821c695b6524b15bcd4aef8d`
  - Size: 287479 bytes (Brotli q11: 105,035 bytes)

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

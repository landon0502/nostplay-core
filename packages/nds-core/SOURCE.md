# Corresponding Source

This document identifies the source code for the object code distributed in
`@nostplay/nds-core` (npm scoped package).

## Exact upstream revision

- Upstream repository: <https://github.com/melonDS-emu/melonDS>
- Tag: `1.1`
- Commit: `b86390e4428bf38ce4c1ce0e9ca446d6d25955e8`
- Commit tree: <https://github.com/melonDS-emu/melonDS/tree/b86390e4428bf38ce4c1ce0e9ca446d6d25955e8>
- Upstream archive: <https://github.com/melonDS-emu/melonDS/archive/b86390e4428bf38ce4c1ce0e9ca446d6d25955e8.tar.gz>
- Upstream license: `LICENSE` in that commit, GNU GPL version 3 or later
  (`GPL-3.0-or-later`)
- Bundled components: `FreeBIOS` (`BSD-3-Clause`), `blip_buf`
  (`LGPL-2.1-or-later`), `teakra` (`MIT`), `FatFs` (ChaN FatFs license),
  `tiny-AES-c` (`Unlicense`), `xxhash` (`BSD-2-Clause`), `sha1` (public domain)

## Local modifications

The local WebAssembly adapter is `native/nds_wasm.cpp`. It is compiled
separately and linked against the static `core` library built from the pinned
upstream tree; no upstream source file is modified. The adapter provides:

- a single-threaded, in-memory implementation of `melonDS::Platform`
  (file APIs return empty/null, logging is a no-op, threads/semaphores/mutexes
  are stubs, network/camera/mic/addon/RTC-write callbacks are no-ops);
- `nds_wasm_init` / `nds_wasm_dispose`: lifecycle;
- `nds_wasm_load_bios`: optional ARM9 (4096 bytes), ARM7 (16384 bytes) BIOS and
  firmware injection before ROM load; defaults to built-in FreeBIOS and
  generated firmware when omitted;
- `nds_wasm_set_datetime`: host RTC date/time injection;
- `nds_wasm_load_rom`: in-memory `.nds` ROM loading via
  `melonDS::NDSCart::ParseROM`, `NDSArgs` with JIT disabled and software 3D
  renderer, direct-boot setup and `NDS::Start`;
- `nds_wasm_run_frame`: deterministic one-frame stepping via `NDS::RunFrame`,
  project button mask translation, touch screen and lid state;
- combined RGBA8888 framebuffer (`256 x 384`, top screen then bottom screen)
  converted from `GPU::Framebuffer`;
- interleaved S16 stereo PCM at 48000 Hz drained from `SPU::ReadOutput`;
- savestate capture/restore using `Savestate` and `NDS::DoSavestate`;
- battery save capture/restore through `NDS::GetNDSSave` /
  `NDS::SetNDSSave`;
- cheat ABI v1 (`nds_wasm_cheat_abi_version`, `nds_wasm_cheats_apply`,
  `nds_wasm_cheats_clear`) building `melonDS::ARCode` entries for
  `AREngine::Cheats`.

The build uses Emscripten with the flags documented in
`scripts/build-wasm.sh`: CMake `BUILD_QT_SDL=OFF`, `ENABLE_JIT=OFF`,
`ENABLE_OGLRENDERER=OFF`, `ENABLE_GDBSTUB=OFF`, `ENABLE_LTO_RELEASE=OFF`,
`ENABLE_LTO=OFF`; C/C++ flags include `-O3 -DNDEBUG`, `-include stdlib.h`
(and `-Wno-invalid-offsetof -include cstdlib` for C++). The final standalone
WASM uses `STANDALONE_WASM=1`, `FILESYSTEM=0`, `ALLOW_MEMORY_GROWTH=1`,
`INITIAL_MEMORY=67108864`, `MAXIMUM_MEMORY=1073741824`, `STACK_SIZE=4194304`,
and an explicit export list. No ROMs, Nintendo BIOS dumps or game data are part
of the source or binary distribution; melonDS's BSD-licensed FreeBIOS and
generated firmware are compiled into the WASM.

## Packaged binary

- Artifact: `wasm/nds.wasm`
- SHA-256: `79a139e5bc5f611ee2dfc0c8066d668eee3f40ac66438dd8c080b548b4af503f`
- Size: 1,231,546 bytes

## Complete source archive for a release

A distributor must attach the corresponding source archive to the same release
page as the npm package. With a full Git checkout of the pinned upstream commit:

```bash
MELONDS_SOURCE_DIR=/path/to/melonDS pnpm --filter @nostplay/nds-core run source:archive
```

The command writes:

```text
release/nostplay-nds-core-<version>-source.tar.gz
release/nostplay-nds-core-<version>-source.tar.gz.sha256
```

The archive contains the exact upstream tree at the pinned commit, the local
adapter, build scripts, license files and package metadata. Keep this archive
available for as long as the corresponding npm version is distributed.

## Rebuild

Run from `packages/nds-core` (or prefix each command with
`pnpm --filter @nostplay/nds-core` from the workspace root):

```bash
EMSDK_DIR=/path/to/emsdk \
MELONDS_SOURCE_DIR=/path/to/melonDS \
bash scripts/build-wasm.sh

pnpm run build
pnpm run test
pnpm run verify:package
```

The source checkout must be at the exact commit above. The build script rejects a
different commit when the checkout exposes Git metadata.

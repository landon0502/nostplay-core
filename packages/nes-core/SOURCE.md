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

- an in-memory ROM entry point instead of filesystem-backed ROM loading;
- a synchronous frame ABI with RGBA8888 framebuffer output;
- independent player 1 and player 2 joypad masks;
- PCM, save-state, and battery-RAM accessors;
- a no-op Libretro frontend environment limited to the packaged runtime.

The build uses Emscripten with the flags documented in
`scripts/build-wasm.sh`. No ROMs or game data are part of the source or binary
distribution.

## Packaged binary

- Artifact: `wasm/fceux.wasm`
- SHA-256: `0b961e44209fa73404b5b291c3497f26b47c1e86782a08804d97a4cc5717a1ff`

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

# Third-Party Notices

## FCEUX Libretro

- Upstream: <https://github.com/negativeExponent/libretro-fceux>
- Upstream project: <https://github.com/TASEmulators/fceux>
- Commit: `358c0f9f9f1e3bb55dd8e044c317350bf970093c`
- Version: FCEUX 2.7.0
- License: `GPL-2.0-or-later`
- Copyright: retained by FCEUX, Libretro FCEUX, and their respective contributors
- Distributed artifact: `wasm/fceux.wasm`
- Local adapter: `native/fceux_wasm.cpp`

The packaged WASM is built from the fixed upstream commit with a memory-ROM-only
host ABI. The complete GPL-2.0 text is included in `LICENSE`. Exact source and
rebuild instructions are in `SOURCE.md`.

This package does not include or grant rights to any NES/Famicom ROM, game,
artwork, music, trademark, or other third-party content.

## libretro-common

- Source: the `src/drivers/libretro/libretro-common` directory at the pinned
  FCEUX Libretro commit
- Usage: portability, stream, string, time, and virtual-filesystem support
  compiled into the WebAssembly runtime
- License: retained per-file in the corresponding source archive

## Emscripten

- Upstream: <https://github.com/emscripten-core/emscripten>
- Usage: C/C++ to standalone WebAssembly compiler and runtime support
- License: Emscripten's upstream MIT/University of Illinois terms; retain the
  toolchain notices with any source or binary redistribution when required

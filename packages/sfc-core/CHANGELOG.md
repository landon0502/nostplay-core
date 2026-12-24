# @nostplay/sfc-core

## 1.0.1

### Patch Changes

- Optimize WASM hot paths: build with LTO/function-sections and garbage collection, speed up RGB565→RGBA8888 conversion with component lookup tables (SIMD path remains optional and off for device compatibility), pre-reserve audio buffers, and cache WASM framebuffer/audio TypedArray views to reduce per-frame allocations.

## 1.0.0

### Major Changes

- Initial release: host-agnostic Snes9x WebAssembly runtime for Super Nintendo
  Entertainment System emulation, with browser and WeChat mini-game host
  injection.
- Adds in-memory `.sfc` / `.smc` ROM loading, dynamic 256x224 (up to hi-res)
  RGBA8888 output, 32040 Hz stereo S16 PCM, two-player 12-button input, NTSC/PAL
  region and frame-rate reporting, savestates, SRAM battery saves, RTC saves
  and atomic cheat ABI v1.
- Builds as a standalone, single-threaded, fixed-memory WASM with standard
  Snes9x special chip support and no filesystem dependency.
- Adds package verification and corresponding-source archive tooling.
- Note: Snes9x is distributed under the non-commercial/personal-use Snes9x
  license; see `LICENSE` and `NOTICE.md`.

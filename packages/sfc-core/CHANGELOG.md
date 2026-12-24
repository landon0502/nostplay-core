# @nostplay/sfc-core

## Unreleased

### Patch Changes

- Switch the WebAssembly core from Snes9x to PocketSNES (`libretro/snes9x2002`,
  a Snes9x 1.39 port optimized for low-power devices). In local Node
  benchmarks the new core is roughly 2x faster on typical 2D titles, with
  similar speed on SuperFX titles.
- Add local compatibility fixes for snes9x2002: support 7/8 MiB ROMs
  (`MAX_ROM_SIZE` 12 MiB), standard PAL region detection, and ExHiROM mapping
  (e.g. Fire Emblem 4).
- Update NTSC/PAL frame-rate constants and reporting to the snes9x2002 timing
  (about 59.9227 fps / 50.3197 fps).
- Cheat ABI v1 now validates Pro Action Replay and Game Genie codes with the
  snes9x2002 converters and uses the native `S9xAddCheat` list (75 codes
  maximum).
- RTC battery queries return `null` because snes9x2002's libretro glue does
  not expose `RETRO_MEMORY_RTC`; S-RTC state is still included in snapshots.
- Reduced packaged WASM size to about 659 KiB and removed the unused
  `snes_ntsc` license file.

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

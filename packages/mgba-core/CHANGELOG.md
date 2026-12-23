# @nostplay/mgba-core

## 1.0.0

### Major Changes

- Initial release: host-agnostic mGBA 0.10.5 Libretro-memory-style WebAssembly
  runtime for GBA, GB and GBC.
- Adds GBA/GB/GBC ROM loading, RGBA8888 frame output, 32768 Hz stereo PCM,
  10-button input, savestates with RTC extdata, battery save round-trip,
  optional external BIOS injection, and cheat ABI v1 (atomic apply/clear).
- Adds WeChat `WXWebAssembly` and browser host injection patterns, package
  verification and corresponding-source archive tooling.

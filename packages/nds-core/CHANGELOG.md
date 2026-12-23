# @nostplay/nds-core

## 1.0.0

### Major Changes

- Initial release: host-agnostic melonDS 1.1 WebAssembly runtime for Nintendo
  DS (NDS mode).
- Adds in-memory ROM loading, combined 256x384 RGBA8888 dual-screen output,
  48000 Hz stereo PCM audio, 12-button input, touch screen and lid controls,
  savestates, battery save round-trip, optional BIOS/firmware injection, host
  RTC date/time and AR cheat ABI v1.
- Builds melonDS with interpreter only (JIT disabled), software 3D renderer,
  no OpenGL, no threads and no filesystem; supports browser and WeChat
  `WXWebAssembly` host injection.
- Adds package verification and corresponding-source archive tooling.

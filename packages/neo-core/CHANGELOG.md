# @nostplay/neo-core

## 1.0.0

### Major Changes

- Initial release: host-agnostic Geolith WebAssembly runtime for Neo Geo
  AES/MVS cartridge emulation.
- Adds in-memory `.neo` ROM and BIOS zip loading, 304x224 RGBA8888 output,
  44100 Hz stereo S16 PCM, two-player 10-button input, AES/MVS and region
  selection, savestates and 75,776-byte battery saves (NVRAM, MemoryCard,
  CartRAM).
- Bundles a standalone lithogen WASM converter with `NeoZipConverter`,
  `instantiateLithogenWasm`, `NeoZipConversionError` and optional
  `NeoCore.loadRom` ZIP conversion for MAME Neo Geo ROM sets.
- Builds as a standalone, single-threaded, software-rendered WASM without
  filesystem or JS longjmp dependencies; includes a staged Musashi
  bus-error-trap patch for Emscripten.
- Adds package verification and corresponding-source archive tooling.

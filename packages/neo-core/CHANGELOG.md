# @nostplay/neo-core

## 1.0.2

### Patch Changes

- Replaced the Geolith runtime with FinalBurn Neo (FBNeo, pinned commit
  `88e7f4a5966d1f5f6e9a6ea889c406dce7b3d4ab`); FBNeo uses a non-commercial
  license with MAME license terms and requires modified source to be made
  public. See `LICENSE`, `NOTICE.md`, and `SOURCE.md`.
- `loadRom` now takes a MAME/FBNeo Neo Geo ROM set ZIP plus `neogeo.zip` and
  `{ setName }` (`loadRom(romZip, biosZip, { setName })`) and loads the ZIP
  archives directly from WASM memory. The previous `.neo`/lithogen ZIP
  converter, `NeoZipConverter` APIs, and `lithogen.wasm` artifact were removed.
- Provides 304x224 RGBA8888 output, stereo S16 PCM, two-player 10-button input,
  AES/MVS and region BIOS profiles, FBNeo libretro savestates, and
  196,608-byte battery saves (64 KiB NVRAM + 128 KiB MemoryCard).
- Builds a standalone single-threaded WASM from the pinned FBNeo `neogeo`
  libretro subset with local in-memory archive and Musashi/Emscripten patches.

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

---
'@nostplay/neo-core': major
---

Add `@nostplay/neo-core`: a Neo Geo AES/MVS WebAssembly runtime built from
pinned Geolith (BSD-3-Clause), with browser and WeChat mini-game host
injection. Loads `.neo` ROMs and BIOS zips in memory, with 304x224 RGBA8888
output, 44100 Hz stereo PCM, two-player 10-button input, AES/MVS and region
configuration, savestates and NVRAM/MemoryCard/CartRAM battery saves; includes
a Musashi Emscripten build patch, plus a bundled standalone lithogen WASM
(BSD-3-Clause) and `NeoZipConverter`/`instantiateLithogenWasm` APIs for
in-memory MAME `.zip` to `.neo` conversion (also usable through optional
`NeoCore.loadRom` ZIP support), source archive and package verification scripts.

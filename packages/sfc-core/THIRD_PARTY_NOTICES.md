# Third-Party Notices

## PocketSNES (Snes9x 2002)

- Project: PocketSNES / snes9x2002 (libretro port)
- Source: <https://github.com/libretro/snes9x2002>
- Commit: `42779d0fae5da7cb66a5fef21f504a079078d91a`
- License: Snes9x license (non-commercial, personal use only)
- Copyright: Gary Henderson, Jerremy Koot, Ivar, zsKnight, _Demo_, Daniel De
  Matteis and other Snes9x / PocketSNES contributors
- Included text: `LICENSE`
- Local changes: `third_party/snes9x2002/pocket-snes-wasm.patch`

## libretro-common

- Source: `libretro/libretro-common/` in the pinned snes9x2002 tree
  (`streams/memory_stream.c` and headers used by the core)
- License: MIT
- Copyright: The RetroArch team and contributors
- Included text: `licenses/libretro-common-MIT.txt`

## Emscripten runtime support

The packaged standalone WASM contains Emscripten runtime support code
compiled from Emscripten (MIT / University of Illinois NCSA licenses,
<https://emscripten.org/>).

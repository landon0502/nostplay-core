# Third-Party Notices

## Geolith

- Project: Geolith (libretro port)
- Source: <https://github.com/libretro/geolith-libretro>
- Commit: `b165a0dfbfcb3b048f6da3f61cbeab2cc57f9a43`
- License: BSD 3-Clause (`BSD-3-Clause`)
- Copyright: Rupert Carmichael and contributors
- Included text: `LICENSE`

## lithogen

- Project: lithogen (MAME Neo Geo ZIP to TerraOnion `.neo` converter)
- Source: <https://github.com/carmiker/lithogen>
- Commit: `ef0f9bd94e31689def44b49e0f8351e0206b622d`
- License: BSD 3-Clause (`BSD-3-Clause`)
- Copyright: Rupert Carmichael; decryption algorithms, tables, and ROM layout
  data are derived from MAME (BSD-3-Clause), copyright-holders S. Smith,
  David Haywood, Fabio Priuli, and the MAME development team
- Included text: `third_party/lithogen/LICENSE`
- Bundled component: miniz (MIT; see `licenses/miniz-MIT.txt`)
- Local wrapper and build-time patch: `third_party/lithogen/neo_convert_wasm.c`,
  `third_party/lithogen/zipio-memory.patch`
- Packaged artifact: `wasm/lithogen.wasm`

## Musashi 68000

- Source: `src/m68k/` in the pinned Geolith tree
- License: MIT
- Copyright: Karl Stenerud
- Included text: `licenses/musashi-readme.txt`

## YMFM-C

- Source: `src/ymfm/` in the pinned Geolith tree
- License: BSD 3-Clause
- Copyright: Aaron Giles, Rupert Carmichael
- Included text: `licenses/ymfm-BSD-3-Clause.txt`

## Jolly Good Z80

- Source: `src/z80/` in the pinned Geolith tree
- License: MIT
- Copyright: Nicolas Allemand, Rupert Carmichael, rofl0r
- Included text: `licenses/jolly-good-z80-MIT.txt`

## miniz

- Source: `deps/miniz/` in the pinned Geolith tree
- License: MIT
- Copyright: RAD Game Tools, Valve Software, Rich Geldreich, Tenacious Software
- Included text: `licenses/miniz-MIT.txt`

## Speex resampler

- Source: `deps/speex/` in the pinned Geolith tree
- License: BSD 3-Clause
- Copyright: Xiph.org Foundation
- Included text: `licenses/speex-BSD-3-Clause.txt`

## zstd

- Source: `deps/zstd/` in the pinned Geolith tree
- License: BSD 3-Clause
- Copyright: Meta Platforms, Inc. and contributors
- Included text: `licenses/zstd-BSD-3-Clause.txt`

## Emscripten runtime support

The packaged standalone WASM contains Emscripten runtime support code
compiled from Emscripten (MIT / University of Illinois NCSA licenses,
<https://emscripten.org/>).

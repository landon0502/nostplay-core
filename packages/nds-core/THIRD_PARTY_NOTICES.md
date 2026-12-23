# Third-Party Notices

## melonDS

- Project: melonDS
- Source: <https://github.com/melonDS-emu/melonDS>
- Version: 1.1
- Commit: `b86390e4428bf38ce4c1ce0e9ca446d6d25955e8`
- License: GNU GPL version 3 or later (`GPL-3.0-or-later`)
- Copyright: melonDS team and contributors

melonDS is compiled to WebAssembly (`libcore` static library) and exposed
through the `@nostplay/nds-core` runtime.

## FreeBIOS

- Source: `freebios/` in the pinned melonDS tree
- License: BSD 3-Clause
- Copyright: Gilead Kutnick
- Included text: `licenses/freebios-BSD-3-Clause.txt`

Default ARM9/ARM7 BIOS replacement compiled into the WASM. No Nintendo BIOS
images are bundled.

## blip_buf

- Project: blip_buf 1.1.0
- Source: <http://www.slack.net/~ant/>
- License: GNU LGPL 2.1 or later (`LGPL-2.1-or-later`)
- Copyright: Shay Green
- Included text: `licenses/blip_buf-LGPL-2.1.txt`

## teakra

- Source: `src/teakra/` in the pinned melonDS tree
- License: MIT
- Copyright: Weiyi Wang and contributors
- Included text: `licenses/teakra-MIT.txt`

## FatFs

- Source: `src/fatfs/` in the pinned melonDS tree
- License: ChaN FatFs license
- Copyright: ChaN
- Included text: `licenses/fatfs-license.txt`

## tiny-AES-c

- Source: `src/tiny-AES-c/` in the pinned melonDS tree
- License: Unlicense / public domain
- Included text: `licenses/tiny-AES-Unlicense.txt`

## xxhash

- Source: `src/xxhash/` in the pinned melonDS tree
- License: BSD 2-Clause
- Copyright: Yann Collet
- Included text: `licenses/xxhash-BSD-2-Clause.txt`

## sha1

- Source: `src/sha1/sha1.c` in the pinned melonDS tree
- License: public domain
- Copyright: Steve Reid
- Note: `licenses/sha1-public-domain.txt`

## Emscripten runtime support

The packaged standalone WASM contains Emscripten/libc runtime support code
compiled from Emscripten (MIT license, <https://emscripten.org/>). See the
Emscripten repository for details.

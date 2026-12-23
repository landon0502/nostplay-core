# Third-Party Notices

## mGBA

- Project: mGBA
- Source: <https://github.com/mgba-emu/mgba>
- Version: 0.10.5
- Commit: `26b7884bc25a5933960f3cdcd98bac1ae14d42e2`
- License: Mozilla Public License 2.0 (`MPL-2.0`)
- Copyright: mGBA contributors, including Jeffrey Pfau

mGBA is distributed under the MPL-2.0. This package compiles its `libmgba`
core library (GBA and GB cores) to WebAssembly and exposes it through the
`@nostplay/mgba-core` host-agnostic runtime.

## blip_buf

- Project: blip_buf 1.1.0
- Source: <http://www.slack.net/~ant/>
- License: GNU Lesser General Public License 2.1 or later (`LGPL-2.1-or-later`)
- Copyright: Shay Green
- Included text: `licenses/blip_buf-LGPL-2.1.txt`

Used by mGBA's GBA audio path and linked into the packaged WASM.

## inih

- Project: inih
- Source: <https://github.com/benhoyt/inih>
- License: BSD 3-Clause (`BSD-3-Clause`)
- Copyright: Ben Hoyt
- Included text: `licenses/inih-BSD-3-Clause.txt`

Used by mGBA's configuration parser and linked into the packaged WASM.

## Emscripten runtime support

The packaged standalone WASM contains Emscripten/libc runtime support code
compiled from Emscripten (MIT license, <https://emscripten.org/>). See the
Emscripten repository for details.

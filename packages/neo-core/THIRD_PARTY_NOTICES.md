# Third-Party Notices

## FinalBurn Neo (FBNeo)

- Project: FinalBurn Neo (FBNeo)
- Source: <https://github.com/libretro/fbneo>
- Commit: `88e7f4a5966d1f5f6e9a6ea889c406dce7b3d4ab`
- License: FB Neo license plus MAME license terms; see `LICENSE`
- Copyright: Team FB Neo and contributors; portions copyright Dave (FinalBurn),
  MAMEdev and contributors
- Included text: `LICENSE`

## Bundled and statically linked components

The packaged `wasm/neo.wasm` is built from the `neogeo` libretro subset of the
pinned FBNeo tree.

- Musashi 68000 CPU core — MIT (`licenses/musashi-readme.txt`)
- YMFM — BSD 3-Clause (`licenses/ymfm-BSD-3-Clause.txt`)
- zlib — zlib license (`licenses/zlib.txt`)
- Zstandard (zstd) — BSD 3-Clause (`licenses/zstd-BSD-3-Clause.txt`)
- libchdr — BSD 3-Clause (`licenses/libchdr-BSD-3-Clause.txt`)
- LZMA SDK — public domain (`licenses/lzma-public-domain.txt`)
- dr_libs — Unlicense or MIT No Attribution (`licenses/dr_libs-Unlicense-MIT.txt`)
- plutosvg — MIT (`licenses/plutosvg-MIT.txt`)
- plutovg — MIT (`licenses/plutovg-MIT.txt`)
- libspng — BSD 2-Clause (`licenses/libspng-BSD-2-Clause.txt`)
- libpng-derived rasterizer portions in libspng — PNG Reference Library
  License 2.0 (`licenses/libpng-2.0.txt`)

## Emscripten runtime support

The packaged standalone WASM contains Emscripten runtime support code
compiled from Emscripten (MIT / University of Illinois NCSA licenses,
<https://emscripten.org/>).

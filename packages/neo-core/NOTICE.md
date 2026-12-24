# Open Source Notice

`@nostplay/neo-core` is an independent package derived from FinalBurn Neo
(FBNeo) libretro (<https://github.com/libretro/fbneo>), pinned at commit
`88e7f4a5966d1f5f6e9a6ea889c406dce7b3d4ab`. It is not an official FBNeo
release.

## Licensing summary

- FBNeo source: FB Neo license with additional MAME license terms. The full
  verbatim license text is in `LICENSE`. Key restrictions include:
  - you may not sell, lease, rent, or otherwise seek monetary profit from
    FBNeo;
  - you must make public any changes you make to the source code;
  - you must include the full license text verbatim;
  - you may not distribute FBNeo with ROM images unless you have the legal
    right to do so;
  - you may not ask for donations to support work on any project using the
    FBNeo source code.
- FBNeo also incorporates MAME-derived code under the MAME license terms
  reproduced in `LICENSE`.
- Bundled components (license texts in `licenses/`):
  - Musashi 68000 CPU core: MIT (`licenses/musashi-readme.txt`)
  - YMFM: BSD 3-Clause (`licenses/ymfm-BSD-3-Clause.txt`)
  - zlib: zlib license (`licenses/zlib.txt`)
  - zstd: BSD 3-Clause (`licenses/zstd-BSD-3-Clause.txt`)
  - libchdr: BSD 3-Clause (`licenses/libchdr-BSD-3-Clause.txt`)
  - LZMA SDK: public domain (`licenses/lzma-public-domain.txt`)
  - dr_libs: Unlicense / MIT-0 (`licenses/dr_libs-Unlicense-MIT.txt`)
  - plutosvg and plutovg: MIT (`licenses/plutosvg-MIT.txt`,
    `licenses/plutovg-MIT.txt`)
  - libspng: BSD 2-Clause (`licenses/libspng-BSD-2-Clause.txt`), including
    libpng-derived code under the PNG Reference Library License 2.0
    (`licenses/libpng-2.0.txt`)

The packaged WASM statically links these components. Redistributors must
retain the copyright notices and license texts. Because the FB Neo license is
non-commercial and requires modified source to be public, the package is
published under `SEE LICENSE IN LICENSE` and ships a corresponding-source
archive (see `SOURCE.md`).

No commercial Neo Geo ROMs or SNK BIOS images are included in this package.
Users must provide their own MAME/FBNeo Neo Geo ROM set ZIP and matching
`neogeo.zip` BIOS archive that they are legally entitled to use. This notice is
not legal advice.

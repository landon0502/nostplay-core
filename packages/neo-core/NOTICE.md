# Open Source Notice

`@nostplay/neo-core` is an independent package derived from Geolith
(<https://github.com/libretro/geolith-libretro>), pinned at commit
`b165a0dfbfcb3b048f6da3f61cbeab2cc57f9a43`. It is not an official Geolith
release.

## Licensing summary

- Geolith source: BSD 3-Clause (`BSD-3-Clause`). The complete license text is
  in `LICENSE`.
- Bundled components:
  - Musashi 68000 CPU emulator: MIT (`licenses/musashi-readme.txt`)
  - YMFM-C: BSD 3-Clause (`licenses/ymfm-BSD-3-Clause.txt`)
  - Jolly Good Z80: MIT (`licenses/jolly-good-z80-MIT.txt`)
  - miniz: MIT (`licenses/miniz-MIT.txt`)
  - Speex resampler: BSD 3-Clause (`licenses/speex-BSD-3-Clause.txt`)
  - zstd: BSD 3-Clause (`licenses/zstd-BSD-3-Clause.txt`)

The packaged WASM statically links these components. Redistributors must
retain the copyright notices and license texts. The package license expression
is `BSD-3-Clause AND MIT`.

No commercial Neo Geo ROMs or SNK BIOS images are included in this package.
Users must provide their own `.neo` ROM and matching BIOS zip. This notice is
not legal advice.

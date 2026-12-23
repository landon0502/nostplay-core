# Open Source Notice

`@nostplay/snes-core` is an independent package derived from Snes9x
(<https://github.com/libretro/snes9x>), pinned at commit
`af870e0e46e02c64818d02db221040cc06d4aafc`. It is not an official Snes9x
release.

## Licensing summary

- Snes9x source: the Snes9x license in `LICENSE`. It permits use, copying,
  modification and distribution in binary and source forms **for
  non-commercial purposes only**, and states that Snes9x is freeware for
  **personal use only**. Commercial users must seek permission from the
  copyright holders; the upstream notice also states that commercial rights
  will not be given. This is not an OSI-approved open-source license.
- `snes_ntsc` filter: GNU LGPL 2.1 (`licenses/snes_ntsc-LGPL-2.1.txt`).
- `libretro-common`: MIT (`licenses/libretro-common-MIT.txt`).

The packaged WASM statically links the above components. Distributors must
retain all copyright notices and license texts, and must comply with the
Snes9x non-commercial/personal-use terms and the LGPL source/relinking
requirements. **Do not include this package in a commercial product without
obtaining permission from the Snes9x copyright holders and completing an
independent legal review.**

No ROMs, game data or BIOS images are included in this package. Users must
provide their own legally obtained `.sfc`/`.smc` ROM. This notice is not legal
advice.

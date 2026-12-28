# Open Source Notice

`@nostplay/sfc-core` is an independent package wrapping Snes9x 2005
(<https://github.com/libretro/snes9x2005>), pinned at commit
`a79dfe9047e7fec58808aefe48ad2bf499c7af11`. It is not an official Snes9x or
libretro release.

## Licensing summary

- Snes9x 2005 source: the Snes9x license in `LICENSE`. It permits use,
  copying, modification and distribution in binary and source forms **for
  non-commercial purposes only**, and states that Snes9x is freeware for
  **personal use only**. Commercial users must seek permission from the
  copyright holders; the upstream notice also states that commercial rights
  will not be given. This is not an OSI-approved open-source license.
- `libretro-common`: MIT (`licenses/libretro-common-MIT.txt`).

The packaged WASM statically links the above components. Distributors must
retain all copyright notices and license texts, and must comply with the
Snes9x non-commercial/personal-use terms. **Do not include this package in a
commercial product without obtaining permission from the Snes9x copyright
holders and completing an independent legal review.**

No ROMs, game data or BIOS images are included in this package. Users must
provide their own legally obtained `.sfc`/`.smc` ROM. This notice is not legal
advice.
